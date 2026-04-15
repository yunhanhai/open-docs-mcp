import { contentHash } from "../utils/hash.js";
import { estimateTokens } from "../utils/tokens.js";

/** 分块结果 */
export interface Chunk {
  id: string;
  content: string;
  sectionPath: string;
  headings: string[];
  codeBlockCount: number;
  tokenCount: number;
}

/** 分块配置 */
interface ChunkerOptions {
  /** 目标分块大小（token），默认 500 */
  targetSize?: number;
  /** 最大分块大小（token），默认 800 */
  maxSize?: number;
  /** 最小分块大小（token），小于此值合并到前一块 */
  minSize?: number;
}

const DEFAULTS: Required<ChunkerOptions> = {
  targetSize: 500,
  maxSize: 800,
  minSize: 50,
};

/**
 * 按 Markdown 标题进行语义分块
 * - 以 ## / ### 标题为主分割点
 * - 代码块完整保留，不拆分
 * - 过大的块按段落进一步拆分
 * - 过小的块合并到前一块
 */
export function chunkDocument(
  markdown: string,
  docPath: string,
  opts?: ChunkerOptions,
): Chunk[] {
  const { targetSize, maxSize, minSize } = { ...DEFAULTS, ...opts };

  // 第一步：按标题拆分为 Section
  const sections = splitBySections(markdown);

  // 第二步：处理每个 Section
  const rawChunks: Chunk[] = [];

  for (const section of sections) {
    const tokens = estimateTokens(section.content);

    if (tokens <= maxSize) {
      // 尺寸合适，直接作为一个 chunk
      rawChunks.push(makeChunk(section.content, section.headingPath, docPath));
    } else {
      // 过大，按段落进一步拆分
      const subChunks = splitByParagraphs(section.content, targetSize, maxSize);
      for (const sub of subChunks) {
        rawChunks.push(makeChunk(sub, section.headingPath, docPath));
      }
    }
  }

  // 第三步：合并过小的块
  const merged: Chunk[] = [];
  for (const chunk of rawChunks) {
    if (
      merged.length > 0
      && chunk.tokenCount < minSize
      && merged[merged.length - 1].tokenCount + chunk.tokenCount <= maxSize
    ) {
      const prev = merged[merged.length - 1];
      const combined = `${prev.content}\n\n${chunk.content}`;
      merged[merged.length - 1] = makeChunk(
        combined,
        prev.sectionPath || chunk.sectionPath,
        docPath,
      );
    } else {
      merged.push(chunk);
    }
  }

  return merged;
}

// --- 内部工具 ---

interface Section {
  content: string;
  headingPath: string;  // 如 "API > Hooks > useEffect"
}

/** 按 Markdown 标题拆分 */
function splitBySections(md: string): Section[] {
  const lines = md.split("\n");
  const sections: Section[] = [];
  let currentLines: string[] = [];
  let headingStack: string[] = [];
  let currentLevel = 0;

  for (const line of lines) {
    const headingMatch = line.match(/^(#{1,4})\s+(.+)/);

    if (headingMatch) {
      // 遇到新标题，保存前一个 section
      if (currentLines.length > 0) {
        const content = currentLines.join("\n").trim();
        if (content) {
          sections.push({ content, headingPath: headingStack.join(" > ") });
        }
      }

      // 更新标题栈
      const level = headingMatch[1].length;
      const title = headingMatch[2].trim();

      if (level <= currentLevel) {
        // 同级或更高级标题，截断栈
        headingStack = headingStack.slice(0, level - 1);
      }
      headingStack[level - 1] = title;
      headingStack = headingStack.slice(0, level);
      currentLevel = level;
      currentLines = [line];
    } else {
      currentLines.push(line);
    }
  }

  // 最后一个 section
  if (currentLines.length > 0) {
    const content = currentLines.join("\n").trim();
    if (content) {
      sections.push({ content, headingPath: headingStack.join(" > ") });
    }
  }

  return sections;
}

/** 按段落拆分过大的 section（保证代码块不被拆分） */
function splitByParagraphs(
  text: string,
  targetSize: number,
  maxSize: number,
): string[] {
  // 用空行分段，但保持代码块完整
  const blocks = splitPreservingCodeBlocks(text);
  const result: string[] = [];
  let current: string[] = [];
  let currentTokens = 0;

  for (const block of blocks) {
    const blockTokens = estimateTokens(block);

    if (currentTokens + blockTokens > maxSize && current.length > 0) {
      result.push(current.join("\n\n"));
      current = [block];
      currentTokens = blockTokens;
    } else {
      current.push(block);
      currentTokens += blockTokens;

      if (currentTokens >= targetSize) {
        result.push(current.join("\n\n"));
        current = [];
        currentTokens = 0;
      }
    }
  }

  if (current.length > 0) {
    result.push(current.join("\n\n"));
  }

  return result;
}

/** 按空行分割，但保证代码块内的空行不作为分割点 */
function splitPreservingCodeBlocks(text: string): string[] {
  const blocks: string[] = [];
  const lines = text.split("\n");
  let current: string[] = [];
  let inCodeBlock = false;

  for (const line of lines) {
    if (line.startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      current.push(line);
      continue;
    }

    if (!inCodeBlock && line.trim() === "" && current.length > 0) {
      blocks.push(current.join("\n"));
      current = [];
    } else {
      current.push(line);
    }
  }

  if (current.length > 0) {
    blocks.push(current.join("\n"));
  }

  return blocks;
}

/** 创建 Chunk 对象 */
function makeChunk(content: string, sectionPath: string, docPath: string): Chunk {
  const headings = extractHeadings(content);
  const codeBlockCount = (content.match(/```/g) ?? []).length / 2;

  return {
    id: contentHash(`${docPath}:${content}`),
    content,
    sectionPath: sectionPath || docPath,
    headings,
    codeBlockCount: Math.floor(codeBlockCount),
    tokenCount: estimateTokens(content),
  };
}

/** 提取内容中的标题 */
function extractHeadings(md: string): string[] {
  const matches = md.matchAll(/^#{1,4}\s+(.+)/gm);
  return Array.from(matches, (m) => m[1].trim());
}
