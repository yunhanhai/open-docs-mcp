import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";
import { closeDb } from "./storage/database.js";
import { logger } from "./utils/logger.js";

async function main(): Promise<void> {
  logger.info("OpenDocs MCP Server 启动中...");

  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);

  logger.info("OpenDocs MCP Server 已就绪，等待连接...");

  // 优雅退出
  const shutdown = () => {
    logger.info("正在关闭...");
    closeDb();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  logger.error("启动失败:", err);
  process.exit(1);
});
