import type { LibraryMeta, SourceAdapter } from "../sources/adapter.js";
import { findByAlias, searchLibraries, setAlias } from "../storage/fts.js";
import { logger } from "../utils/logger.js";

/**
 * 库名解析器 — 将用户输入的库名解析为具体的库标识
 * 优先级：本地别名 → 本地已索引库 → 远程 registry 搜索
 */
export class Resolver {
  constructor(private adapters: SourceAdapter[]) {}

  async resolve(query: string): Promise<LibraryMeta[]> {
    const normalized = query.trim().toLowerCase();
    logger.info(`解析库名: "${normalized}"`);

    // 1. 本地别名精确匹配
    const aliasMatch = findByAlias(normalized);
    if (aliasMatch) {
      logger.debug(`别名命中: ${normalized} → ${aliasMatch}`);
      const local = searchLibraries(aliasMatch, 1);
      if (local.length > 0) {
        return local.map(toLibraryMeta);
      }
    }

    // 2. 本地已索引库模糊匹配
    const localResults = searchLibraries(normalized, 5);
    if (localResults.length > 0) {
      logger.debug(`本地命中 ${localResults.length} 个结果`);
    }

    // 3. 远程搜索（并行查询所有适配器）
    const remoteResults = await Promise.allSettled(
      this.adapters.map((adapter) => adapter.resolve(normalized)),
    );

    const remote: LibraryMeta[] = [];
    for (const r of remoteResults) {
      if (r.status === "fulfilled") {
        remote.push(...r.value);
      }
    }

    // 合并结果：本地优先，去重
    const seen = new Set<string>();
    const merged: LibraryMeta[] = [];

    for (const lib of localResults.map(toLibraryMeta)) {
      if (!seen.has(lib.id)) {
        seen.add(lib.id);
        merged.push(lib);
      }
    }
    for (const lib of remote) {
      if (!seen.has(lib.id)) {
        seen.add(lib.id);
        merged.push(lib);
      }
    }

    // 自动注册别名
    if (merged.length > 0) {
      setAlias(normalized, merged[0].id);
    }

    return merged.slice(0, 10);
  }
}

function toLibraryMeta(row: { id: string; name: string; source: string; version: string; description: string }): LibraryMeta {
  return {
    id: row.id,
    name: row.name,
    source: row.source,
    version: row.version,
    description: row.description,
  };
}
