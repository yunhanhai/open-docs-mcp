import type Database from "better-sqlite3";
import { logger } from "../utils/logger.js";

/** 数据库迁移 — 创建表结构和索引 */
export function runMigrations(db: Database.Database): void {
  const userVersion = db.pragma("user_version", { simple: true }) as number;

  if (userVersion < 1) {
    logger.info("执行数据库迁移 v1: 创建基础表结构");
    db.exec(MIGRATION_V1);
    db.pragma("user_version = 1");
  }

  logger.debug(`数据库版本: ${db.pragma("user_version", { simple: true })}`);
}

const MIGRATION_V1 = `
  -- 库元信息
  CREATE TABLE IF NOT EXISTS libraries (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    source       TEXT NOT NULL,
    version      TEXT,
    description  TEXT,
    homepage     TEXT,
    repo_url     TEXT,
    indexed_at   TEXT,
    content_hash TEXT,
    doc_count    INTEGER DEFAULT 0
  );

  -- 文档分块
  CREATE TABLE IF NOT EXISTS chunks (
    id              TEXT PRIMARY KEY,
    library_id      TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
    content         TEXT NOT NULL,
    section_path    TEXT,
    source_url      TEXT,
    token_count     INTEGER,
    code_block_count INTEGER DEFAULT 0,
    headings        TEXT,
    created_at      TEXT DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_chunks_library ON chunks(library_id);

  -- FTS5 全文索引
  CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
    content,
    section_path,
    headings,
    content='chunks',
    content_rowid='rowid',
    tokenize='porter unicode61'
  );

  -- FTS5 自动同步触发器
  CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
    INSERT INTO chunks_fts(rowid, content, section_path, headings)
    VALUES (new.rowid, new.content, new.section_path, new.headings);
  END;

  CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
    INSERT INTO chunks_fts(chunks_fts, rowid, content, section_path, headings)
    VALUES ('delete', old.rowid, old.content, old.section_path, old.headings);
  END;

  CREATE TRIGGER IF NOT EXISTS chunks_au AFTER UPDATE ON chunks BEGIN
    INSERT INTO chunks_fts(chunks_fts, rowid, content, section_path, headings)
    VALUES ('delete', old.rowid, old.content, old.section_path, old.headings);
    INSERT INTO chunks_fts(rowid, content, section_path, headings)
    VALUES (new.rowid, new.content, new.section_path, new.headings);
  END;

  -- 库名别名（模糊匹配，不加外键约束 — 别名可在库索引前就注册）
  CREATE TABLE IF NOT EXISTS aliases (
    alias      TEXT PRIMARY KEY,
    library_id TEXT NOT NULL
  );
`;
