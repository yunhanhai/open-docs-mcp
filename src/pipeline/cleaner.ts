import type { RawDocument } from "../sources/adapter.js";

/**
 * 文档清洗器 — 将原始文档转为干净的 Markdown
 * HTML 使用 Readability + Turndown 处理
 * Markdown 直接规范化
 */
export async function cleanDocument(doc: RawDocument): Promise<string> {
  if (doc.format === "html") {
    return cleanHtml(doc.content);
  }
  return cleanMarkdown(doc.content);
}

/** 清洗 HTML：提取主要内容并转为 Markdown */
async function cleanHtml(html: string): Promise<string> {
  // 动态导入，避免不使用 HTML 时加载这些依赖
  const { parseHTML } = await import("linkedom");
  const { Readability } = await import("@mozilla/readability");
  const TurndownService = (await import("turndown")).default;

  const { document } = parseHTML(html);
  const reader = new Readability(document);
  const article = reader.parse();

  if (!article?.content) {
    // Readability 无法提取时，回退到简单标签清理
    return stripHtmlTags(html);
  }

  const turndown = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
  });

  let md = turndown.turndown(article.content);
  md = cleanMarkdown(md);

  // 如果有标题，加上
  if (article.title) {
    md = `# ${article.title}\n\n${md}`;
  }

  return md;
}

/** 规范化 Markdown */
function cleanMarkdown(md: string): string {
  return (
    md
      // 移除 HTML 注释
      .replace(/<!--[\s\S]*?-->/g, "")
      // 移除连续空行（保留最多 2 个换行）
      .replace(/\n{3,}/g, "\n\n")
      // 移除行尾空白
      .replace(/[ \t]+$/gm, "")
      // 移除开头空行
      .replace(/^\n+/, "")
      .trim()
  );
}

/** 简单 HTML 标签剥离（兜底方案） */
function stripHtmlTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
