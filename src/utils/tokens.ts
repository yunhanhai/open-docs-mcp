/**
 * 轻量级 token 计数 — 基于字符数估算
 * 对英文约 1 token ≈ 4 chars，中文约 1 token ≈ 1.5 chars
 * 不引入 tiktoken 等重依赖，估算误差 ±15% 对本场景可接受
 */

const CJK_RANGE = /[\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f]/g;

export function estimateTokens(text: string): number {
  const cjkCount = (text.match(CJK_RANGE) ?? []).length;
  const nonCjkLength = text.length - cjkCount;
  return Math.ceil(nonCjkLength / 4 + cjkCount / 1.5);
}
