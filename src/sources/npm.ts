import type { SourceAdapter, LibraryMeta, RawDocument } from "./adapter.js";
import { logger } from "../utils/logger.js";

/** npm registry 适配器 — 从 npm 获取包信息，从 GitHub 抓取文档 */
export class NpmAdapter implements SourceAdapter {
  name = "npm";

  async resolve(query: string): Promise<LibraryMeta[]> {
    const searchUrl = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(query)}&size=5`;
    logger.debug(`npm 搜索: ${searchUrl}`);

    const res = await fetch(searchUrl);
    if (!res.ok) {
      logger.warn(`npm 搜索失败: ${res.status}`);
      return [];
    }

    const data = (await res.json()) as NpmSearchResponse;
    return data.objects.map((obj) => {
      const pkg = obj.package;
      const repoUrl = extractRepoUrl(pkg.links?.repository);
      return {
        id: `npm:${pkg.name}@${pkg.version}`,
        name: pkg.name,
        source: "npm",
        version: pkg.version,
        description: pkg.description,
        homepage: pkg.links?.homepage ?? pkg.links?.npm,
        repoUrl,
      };
    });
  }

  async fetch(library: LibraryMeta): Promise<RawDocument[]> {
    const docs: RawDocument[] = [];

    // 从 GitHub 仓库获取文档
    const repoUrl = library.repoUrl;
    if (!repoUrl) {
      logger.warn(`${library.name}: 无 GitHub 仓库地址，尝试获取 README`);
      return this.fetchReadmeFromNpm(library.name);
    }

    const { owner, repo } = parseGitHubUrl(repoUrl);
    if (!owner || !repo) {
      logger.warn(`${library.name}: 无法解析 GitHub URL: ${repoUrl}`);
      return this.fetchReadmeFromNpm(library.name);
    }

    // 1. 尝试获取 llms.txt
    const llmsTxt = await this.fetchLlmsTxt(library.homepage);
    if (llmsTxt) {
      docs.push(llmsTxt);
      logger.info(`${library.name}: 获取到 llms.txt`);
      return docs;
    }

    // 2. 尝试获取 docs/ 目录
    const docFiles = await this.fetchGitHubDocs(owner, repo);
    if (docFiles.length > 0) {
      docs.push(...docFiles);
      logger.info(`${library.name}: 从 docs/ 获取 ${docFiles.length} 个文件`);
    }

    // 3. 获取 README
    const readme = await this.fetchGitHubReadme(owner, repo);
    if (readme) {
      docs.push(readme);
    }

    if (docs.length === 0) {
      return this.fetchReadmeFromNpm(library.name);
    }

    return docs;
  }

  /** 尝试从库主页获取 llms.txt */
  private async fetchLlmsTxt(homepage?: string): Promise<RawDocument | null> {
    if (!homepage) return null;

    try {
      const base = homepage.endsWith("/") ? homepage : `${homepage}/`;
      const url = `${base}llms.txt`;
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return null;

      const content = await res.text();
      if (content.length < 50) return null; // 太短，可能不是有效内容

      return { url, content, format: "markdown", path: "llms.txt" };
    } catch {
      return null;
    }
  }

  /** 从 GitHub 获取 docs/ 目录下的 Markdown 文件 */
  private async fetchGitHubDocs(owner: string, repo: string): Promise<RawDocument[]> {
    const docs: RawDocument[] = [];

    try {
      // 获取 docs 目录树
      const treeUrl = `https://api.github.com/repos/${owner}/${repo}/git/trees/HEAD?recursive=1`;
      const headers = githubHeaders();
      const res = await fetch(treeUrl, { headers, signal: AbortSignal.timeout(10000) });
      if (!res.ok) return docs;

      const tree = (await res.json()) as GitTreeResponse;
      const docPaths = tree.tree
        .filter((item) =>
          item.type === "blob"
          && /\.(md|mdx)$/i.test(item.path)
          && /^docs?\//i.test(item.path),
        )
        .slice(0, 30); // 限制文件数量，避免大仓库过载

      // 并行下载（最多 10 个并发）
      const batchSize = 10;
      for (let i = 0; i < docPaths.length; i += batchSize) {
        const batch = docPaths.slice(i, i + batchSize);
        const results = await Promise.allSettled(
          batch.map((item) => this.fetchGitHubFile(owner, repo, item.path)),
        );
        for (const r of results) {
          if (r.status === "fulfilled" && r.value) {
            docs.push(r.value);
          }
        }
      }
    } catch (err) {
      logger.debug(`获取 docs/ 失败: ${err}`);
    }

    return docs;
  }

  /** 获取单个 GitHub 文件内容 */
  private async fetchGitHubFile(owner: string, repo: string, path: string): Promise<RawDocument | null> {
    try {
      const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/HEAD/${path}`;
      const res = await fetch(rawUrl, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return null;

      const content = await res.text();
      return {
        url: `https://github.com/${owner}/${repo}/blob/HEAD/${path}`,
        content,
        format: "markdown",
        path,
      };
    } catch {
      return null;
    }
  }

  /** 获取 GitHub README */
  private async fetchGitHubReadme(owner: string, repo: string): Promise<RawDocument | null> {
    try {
      const url = `https://api.github.com/repos/${owner}/${repo}/readme`;
      const headers = githubHeaders();
      // 请求原始 Markdown 内容
      const res = await fetch(url, {
        headers: { ...headers, Accept: "application/vnd.github.raw+json" },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return null;

      const content = await res.text();
      return {
        url: `https://github.com/${owner}/${repo}#readme`,
        content,
        format: "markdown",
        path: "README.md",
      };
    } catch {
      return null;
    }
  }

  /** 从 npm registry 获取 README（兜底方案） */
  private async fetchReadmeFromNpm(packageName: string): Promise<RawDocument[]> {
    try {
      const url = `https://registry.npmjs.org/${encodeURIComponent(packageName)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return [];

      const data = (await res.json()) as { readme?: string };
      if (!data.readme || data.readme.length < 50) return [];

      return [{
        url: `https://www.npmjs.com/package/${packageName}`,
        content: data.readme,
        format: "markdown",
        path: "README.md",
      }];
    } catch {
      return [];
    }
  }
}

// --- 工具函数 ---

function extractRepoUrl(url?: string): string | undefined {
  if (!url) return undefined;
  // 处理 "git+https://github.com/owner/repo.git" 等格式
  return url.replace(/^git\+/, "").replace(/\.git$/, "");
}

function parseGitHubUrl(url: string): { owner: string; repo: string } {
  const match = url.match(/github\.com\/([^/]+)\/([^/]+)/);
  return { owner: match?.[1] ?? "", repo: match?.[2] ?? "" };
}

function githubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "open-docs-mcp",
  };
  const token = process.env.GITHUB_TOKEN;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

// --- 类型定义 ---

interface NpmSearchResponse {
  objects: Array<{
    package: {
      name: string;
      version: string;
      description?: string;
      links?: {
        npm?: string;
        homepage?: string;
        repository?: string;
      };
    };
  }>;
}

interface GitTreeResponse {
  tree: Array<{
    path: string;
    type: "blob" | "tree";
  }>;
}
