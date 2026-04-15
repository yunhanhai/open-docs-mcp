import { ftsSearch, type FtsSearchResult } from "../storage/fts.js";
import { estimateTokens } from "../utils/tokens.js";
import { logger } from "../utils/logger.js";

export interface SearchResult {
  content: string;
  sourceUrl: string;
  sectionPath: string;
  relevance: number;
}

export interface SearchOutput {
  results: SearchResult[];
  totalTokens: number;
}

/**
 * 搜索引擎 — 在已索引的文档中搜索
 * MVP 阶段使用 FTS5 全文检索，后续可加入向量搜索做 RRF 融合
 */
export class Searcher {
  /**
   * 搜索文档
   * @param libraryId 库标识
   * @param query 查询内容
   * @param maxTokens 返回的最大 token 预算
   */
  search(libraryId: string, query: string, maxTokens: number = 5000): SearchOutput {
    logger.info(`搜索: library=${libraryId}, query="${query}", budget=${maxTokens}`);

    const ftsResults = ftsSearch(libraryId, query, 30);

    if (ftsResults.length === 0) {
      logger.debug("FTS 无结果");
      return { results: [], totalTokens: 0 };
    }

    // 重新排序：对含代码块和标题匹配的结果加权
    const scored = ftsResults.map((r) => ({
      ...r,
      score: computeScore(r, query),
    }));
    scored.sort((a, b) => b.score - a.score);

    // 按 token 预算截取
    const results: SearchResult[] = [];
    let totalTokens = 0;

    for (const item of scored) {
      const tokens = item.tokenCount || estimateTokens(item.content);
      if (totalTokens + tokens > maxTokens && results.length > 0) {
        break; // 已有结果且超预算，停止
      }

      results.push({
        content: item.content,
        sourceUrl: item.sourceUrl,
        sectionPath: item.sectionPath,
        relevance: normalizeScore(item.score),
      });
      totalTokens += tokens;
    }

    logger.info(`返回 ${results.length} 个结果，共 ${totalTokens} tokens`);
    return { results, totalTokens };
  }
}

/** 综合评分：FTS rank + 代码块加权 + 标题匹配加权 */
function computeScore(result: FtsSearchResult, query: string): number {
  // FTS5 的 rank 值为负数，越大越好
  let score = -result.rank;

  // 含代码块的分块 +20%
  if (result.codeBlockCount > 0) {
    score *= 1.2;
  }

  // 查询词命中标题 +30%
  const queryWords = query.toLowerCase().split(/\s+/);
  const headingsLower = (result.headings ?? "").toLowerCase();
  const headingHits = queryWords.filter((w) => headingsLower.includes(w)).length;
  if (headingHits > 0) {
    score *= 1 + 0.3 * (headingHits / queryWords.length);
  }

  return score;
}

/** 将评分归一化到 0-1 范围 */
function normalizeScore(score: number): number {
  // 使用 sigmoid 函数将分数压缩到 0-1
  return Math.round((1 / (1 + Math.exp(-score / 10))) * 100) / 100;
}
