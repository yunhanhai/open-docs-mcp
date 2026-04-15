import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { Resolver } from "./core/resolver.js";
import { Indexer } from "./core/indexer.js";
import { Searcher } from "./core/searcher.js";
import { getLibrary } from "./storage/fts.js";
import { NpmAdapter } from "./sources/npm.js";
import { logger } from "./utils/logger.js";

/** 创建并配置 MCP Server */
export function createServer(): McpServer {
  // 初始化适配器和核心引擎
  const adapters = [new NpmAdapter()];
  const resolver = new Resolver(adapters);
  const indexer = new Indexer(adapters);
  const searcher = new Searcher();

  const server = new McpServer({
    name: "open-docs-mcp",
    version: "0.1.0",
  });

  // --- Tool 1: resolve-library ---
  server.tool(
    "resolve-library",
    "解析库名，返回匹配的库列表。输入库名如 'react'、'vue'、'express'，返回可用的库标识。",
    {
      query: z.string().describe("库名或关键词，如 'react'、'vue'、'django'"),
    },
    async ({ query }) => {
      logger.info(`[resolve-library] query="${query}"`);
      try {
        const libraries = await resolver.resolve(query);

        if (libraries.length === 0) {
          return {
            content: [{ type: "text", text: `未找到匹配 "${query}" 的库。请检查库名是否正确。` }],
          };
        }

        const lines = libraries.map((lib, i) => {
          const indexed = getLibrary(lib.id);
          const status = indexed ? `已索引 (${indexed.docCount} 个文档块)` : "未索引";
          return `${i + 1}. **${lib.name}** (${lib.id})\n   ${lib.description ?? "无描述"}\n   状态: ${status}`;
        });

        return {
          content: [{
            type: "text",
            text: `找到 ${libraries.length} 个匹配库:\n\n${lines.join("\n\n")}`,
          }],
        };
      } catch (err) {
        logger.error(`resolve-library 失败:`, err);
        return { content: [{ type: "text", text: `解析失败: ${err}` }], isError: true };
      }
    },
  );

  // --- Tool 2: query-docs ---
  server.tool(
    "query-docs",
    "查询已索引库的文档。输入库标识和查询内容，返回最相关的文档片段和代码示例。如果库未索引会自动触发索引。",
    {
      libraryId: z.string().describe("库标识（由 resolve-library 返回），如 'npm:react@19.1.0'"),
      query: z.string().describe("查询内容，如 'useEffect cleanup function'、'路由配置'"),
      maxTokens: z.number().optional().default(5000).describe("返回的最大 token 数，默认 5000"),
    },
    async ({ libraryId, query, maxTokens }) => {
      logger.info(`[query-docs] library="${libraryId}", query="${query}"`);

      try {
        // 检查是否已索引
        let lib = getLibrary(libraryId);

        if (!lib) {
          // 未索引，尝试自动索引
          logger.info(`${libraryId} 未索引，尝试自动索引...`);

          // 从 libraryId 解析出 source 和 name
          const parsed = parseLibraryId(libraryId);
          if (!parsed) {
            return {
              content: [{ type: "text", text: `无法解析库标识 "${libraryId}"。请先使用 resolve-library 获取正确的库标识。` }],
              isError: true,
            };
          }

          // 使用 resolver 获取完整的库信息
          const results = await resolver.resolve(parsed.name);
          const match = results.find((r) => r.id === libraryId) ?? results[0];
          if (!match) {
            return {
              content: [{ type: "text", text: `未找到库 "${libraryId}"。请先使用 resolve-library 搜索。` }],
              isError: true,
            };
          }

          const indexResult = await indexer.index(match);
          if (indexResult.chunkCount === 0) {
            return {
              content: [{ type: "text", text: `库 "${match.name}" 索引完成但未获取到文档内容。该库可能没有可用的文档。` }],
            };
          }

          lib = getLibrary(libraryId);
        }

        // 搜索
        const output = searcher.search(libraryId, query, maxTokens);

        if (output.results.length === 0) {
          return {
            content: [{
              type: "text",
              text: `在 ${lib?.name ?? libraryId} 的文档中未找到与 "${query}" 相关的内容。请尝试不同的查询词。`,
            }],
          };
        }

        // 格式化输出
        const sections = output.results.map((r) => {
          const header = r.sectionPath ? `> **${r.sectionPath}**` : "";
          const source = r.sourceUrl ? `\n> 来源: ${r.sourceUrl}` : "";
          return `${header}${source}\n\n${r.content}`;
        });

        const text = `# ${lib?.name ?? libraryId} 文档\n\n${sections.join("\n\n---\n\n")}\n\n---\n*共 ${output.results.length} 个结果，${output.totalTokens} tokens*`;

        return { content: [{ type: "text", text }] };
      } catch (err) {
        logger.error(`query-docs 失败:`, err);
        return { content: [{ type: "text", text: `查询失败: ${err}` }], isError: true };
      }
    },
  );

  // --- Tool 3: index-library ---
  server.tool(
    "index-library",
    "索引指定库的文档。将从数据源抓取文档并建立本地搜索索引。索引后可使用 query-docs 查询。",
    {
      libraryId: z.string().describe("库标识（由 resolve-library 返回），如 'npm:react@19.1.0'"),
      force: z.boolean().optional().default(false).describe("是否强制重新索引（忽略缓存）"),
    },
    async ({ libraryId, force }) => {
      logger.info(`[index-library] library="${libraryId}", force=${force}`);

      try {
        const parsed = parseLibraryId(libraryId);
        if (!parsed) {
          return {
            content: [{ type: "text", text: `无法解析库标识 "${libraryId}"。格式应为 "npm:包名@版本"。` }],
            isError: true,
          };
        }

        // 获取完整的库信息
        const results = await resolver.resolve(parsed.name);
        const match = results.find((r) => r.id === libraryId) ?? results[0];
        if (!match) {
          return {
            content: [{ type: "text", text: `未找到库 "${libraryId}"。` }],
            isError: true,
          };
        }

        const result = await indexer.index(match, force);

        if (result.skipped) {
          return {
            content: [{ type: "text", text: `库 "${match.name}" 文档内容未变化，跳过索引。使用 force=true 可强制重新索引。` }],
          };
        }

        return {
          content: [{
            type: "text",
            text: `库 "${match.name}" 索引完成！\n- 文档块数: ${result.chunkCount}\n- 库标识: ${result.libraryId}\n\n现在可以使用 query-docs 查询文档了。`,
          }],
        };
      } catch (err) {
        logger.error(`index-library 失败:`, err);
        return { content: [{ type: "text", text: `索引失败: ${err}` }], isError: true };
      }
    },
  );

  return server;
}

/** 从 libraryId 解析 source 和 name */
function parseLibraryId(id: string): { source: string; name: string; version?: string } | null {
  // 格式: "npm:react@19.1.0" 或 "npm:react"
  const match = id.match(/^(\w+):(.+?)(?:@(.+))?$/);
  if (!match) return null;
  return { source: match[1], name: match[2], version: match[3] };
}
