import { createHash } from "node:crypto";

/** 计算字符串的 SHA-256 哈希（取前 16 位作为简短 ID） */
export function contentHash(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex").slice(0, 16);
}
