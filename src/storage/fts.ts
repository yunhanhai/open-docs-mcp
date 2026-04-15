import type Database from "better-sqlite3";
import { getDb } from "./database.js";

export interface FtsSearchResult {
  chunkId: string;
  content: string;
  sectionPath: string;
  headings: string;
  sourceUrl: string;
  tokenCount: number;
  codeBlockCount: number;
  rank: number;
}

/**
 * FTS5 全文搜索
 * 使用 BM25 排序，对标题匹配和代码块加权
 */
export function ftsSearch(
  libraryId: string,
  query: string,
  limit: number = 20,
): FtsSearchResult[] {
  const db = getDb();

  // 将用户查询转为 FTS5 匹配表达式：用 OR 连接，每个词加前缀匹配
  // 例: "routing middleware" → "routing"* OR "middleware"*
  const words = query
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const ftsQuery = words.map((word) => `"${word}"*`).join(" OR ");

  if (!ftsQuery) return [];

  const stmt = db.prepare(`
    SELECT
      c.id        AS chunkId,
      c.content,
      c.section_path AS sectionPath,
      c.headings,
      c.source_url   AS sourceUrl,
      c.token_count  AS tokenCount,
      c.code_block_count AS codeBlockCount,
      rank
    FROM chunks_fts f
    JOIN chunks c ON c.rowid = f.rowid
    WHERE chunks_fts MATCH ?
      AND c.library_id = ?
    ORDER BY rank
    LIMIT ?
  `);

  return stmt.all(ftsQuery, libraryId, limit) as FtsSearchResult[];
}

/** 插入库元信息 */
export function upsertLibrary(
  db: Database.Database,
  lib: {
    id: string;
    name: string;
    source: string;
    version?: string;
    description?: string;
    homepage?: string;
    repoUrl?: string;
    contentHash?: string;
    docCount?: number;
  },
): void {
  db.prepare(`
    INSERT INTO libraries (id, name, source, version, description, homepage, repo_url, indexed_at, content_hash, doc_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      version = excluded.version,
      description = excluded.description,
      homepage = excluded.homepage,
      repo_url = excluded.repo_url,
      indexed_at = datetime('now'),
      content_hash = excluded.content_hash,
      doc_count = excluded.doc_count
  `).run(
    lib.id,
    lib.name,
    lib.source,
    lib.version ?? null,
    lib.description ?? null,
    lib.homepage ?? null,
    lib.repoUrl ?? null,
    lib.contentHash ?? null,
    lib.docCount ?? 0,
  );
}

/** 批量插入文档分块 */
export function insertChunks(
  db: Database.Database,
  chunks: Array<{
    id: string;
    libraryId: string;
    content: string;
    sectionPath?: string;
    sourceUrl?: string;
    tokenCount: number;
    codeBlockCount: number;
    headings?: string;
  }>,
): void {
  const stmt = db.prepare(`
    INSERT OR REPLACE INTO chunks (id, library_id, content, section_path, source_url, token_count, code_block_count, headings)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertMany = db.transaction((items: typeof chunks) => {
    for (const c of items) {
      stmt.run(
        c.id,
        c.libraryId,
        c.content,
        c.sectionPath ?? null,
        c.sourceUrl ?? null,
        c.tokenCount,
        c.codeBlockCount,
        c.headings ?? null,
      );
    }
  });

  insertMany(chunks);
}

/** 删除库的所有分块（重新索引前清理） */
export function deleteLibraryChunks(db: Database.Database, libraryId: string): void {
  db.prepare("DELETE FROM chunks WHERE library_id = ?").run(libraryId);
}

/** 查询库是否已索引 */
export function getLibrary(libraryId: string): { id: string; name: string; version: string; docCount: number; indexedAt: string } | undefined {
  const db = getDb();
  return db.prepare(`
    SELECT id, name, version, doc_count AS docCount, indexed_at AS indexedAt
    FROM libraries WHERE id = ?
  `).get(libraryId) as ReturnType<typeof getLibrary>;
}

/** 搜索已索引的库（模糊匹配） */
export function searchLibraries(query: string, limit: number = 10): Array<{ id: string; name: string; source: string; version: string; description: string }> {
  const db = getDb();
  const pattern = `%${query}%`;
  return db.prepare(`
    SELECT id, name, source, version, description
    FROM libraries
    WHERE name LIKE ? OR id LIKE ?
    ORDER BY doc_count DESC
    LIMIT ?
  `).all(pattern, pattern, limit) as Array<{ id: string; name: string; source: string; version: string; description: string }>;
}

/** 通过别名查找库 */
export function findByAlias(alias: string): string | undefined {
  const db = getDb();
  const row = db.prepare("SELECT library_id FROM aliases WHERE alias = ?").get(alias.toLowerCase()) as { library_id: string } | undefined;
  return row?.library_id;
}

/** 设置别名 */
export function setAlias(alias: string, libraryId: string): void {
  const db = getDb();
  db.prepare("INSERT OR REPLACE INTO aliases (alias, library_id) VALUES (?, ?)").run(alias.toLowerCase(), libraryId);
}
