import type { LibraryMeta, SourceAdapter } from "../sources/adapter.js";
import { cleanDocument } from "../pipeline/cleaner.js";
import { chunkDocument } from "../pipeline/chunker.js";
import { getDb } from "../storage/database.js";
import { upsertLibrary, insertChunks, deleteLibraryChunks } from "../storage/fts.js";
import { contentHash } from "../utils/hash.js";
import { logger } from "../utils/logger.js";

/**
 * 文档索引器 — 从数据源抓取文档，清洗、分块、存入 SQLite
 */
export class Indexer {
  constructor(private adapters: SourceAdapter[]) {}

  /** 索引指定库的文档 */
  async index(library: LibraryMeta, force: boolean = false): Promise<IndexResult> {
    const db = getDb();
    logger.info(`开始索引: ${library.id}`);

    // 选择合适的适配器
    const adapter = this.adapters.find((a) => a.name === library.source);
    if (!adapter) {
      throw new Error(`无可用的适配器: ${library.source}`);
    }

    // 抓取原始文档
    const rawDocs = await adapter.fetch(library);
    if (rawDocs.length === 0) {
      logger.warn(`${library.id}: 未获取到任何文档`);
      return { libraryId: library.id, chunkCount: 0, skipped: true };
    }

    // 计算内容哈希，检测是否需要更新
    const allContent = rawDocs.map((d) => d.content).join("");
    const hash = contentHash(allContent);

    if (!force) {
      const existing = db
        .prepare("SELECT content_hash FROM libraries WHERE id = ?")
        .get(library.id) as { content_hash: string } | undefined;
      if (existing?.content_hash === hash) {
        logger.info(`${library.id}: 内容未变化，跳过索引`);
        return { libraryId: library.id, chunkCount: 0, skipped: true };
      }
    }

    // 清洗 + 分块
    const allChunks: Array<{
      id: string;
      libraryId: string;
      content: string;
      sectionPath?: string;
      sourceUrl?: string;
      tokenCount: number;
      codeBlockCount: number;
      headings?: string;
    }> = [];

    for (const doc of rawDocs) {
      const cleaned = await cleanDocument(doc);
      if (cleaned.length < 30) continue;

      const chunks = chunkDocument(cleaned, doc.path);
      for (const chunk of chunks) {
        allChunks.push({
          id: chunk.id,
          libraryId: library.id,
          content: chunk.content,
          sectionPath: chunk.sectionPath,
          sourceUrl: doc.url,
          tokenCount: chunk.tokenCount,
          codeBlockCount: chunk.codeBlockCount,
          headings: JSON.stringify(chunk.headings),
        });
      }
    }

    // 事务写入：先确保 library 存在，再写入 chunks
    upsertLibrary(db, {
      id: library.id,
      name: library.name,
      source: library.source,
      version: library.version,
      description: library.description,
      homepage: library.homepage,
      repoUrl: library.repoUrl,
      contentHash: hash,
      docCount: allChunks.length,
    });
    deleteLibraryChunks(db, library.id);
    insertChunks(db, allChunks);

    logger.info(`${library.id}: 索引完成，${allChunks.length} 个分块`);

    return {
      libraryId: library.id,
      chunkCount: allChunks.length,
      skipped: false,
    };
  }
}

export interface IndexResult {
  libraryId: string;
  chunkCount: number;
  skipped: boolean;
}
