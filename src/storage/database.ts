import Database from "better-sqlite3";
import { join } from "node:path";
import { homedir } from "node:os";
import { mkdirSync } from "node:fs";
import { logger } from "../utils/logger.js";
import { runMigrations } from "./migrations.js";

/** 默认数据库目录 */
const DEFAULT_DIR = join(homedir(), ".open-docs-mcp");
const DEFAULT_DB = join(DEFAULT_DIR, "docs.db");

let db: Database.Database | null = null;

/** 获取数据库实例（单例） */
export function getDb(): Database.Database {
  if (db) return db;

  const dbPath = process.env.OPEN_DOCS_DB ?? DEFAULT_DB;
  const dir = join(dbPath, "..");
  mkdirSync(dir, { recursive: true });

  logger.info(`数据库路径: ${dbPath}`);
  db = new Database(dbPath);

  // 性能优化
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("cache_size = -64000"); // 64MB 缓存

  runMigrations(db);

  return db;
}

/** 关闭数据库连接 */
export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
    logger.info("数据库已关闭");
  }
}
