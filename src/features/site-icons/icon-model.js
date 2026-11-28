/**
 * 站点图标缓存的数据规则（纯函数）。
 *
 * 缓存结构：{ [origin]: { status: "ok", dataUrl, sourceUrl, fetchedAt } | { status: "failed", fetchedAt } }
 * 以站点 origin 为键：只改网址路径时继续复用同一个图标。
 * 失败也会记一条，保证「每个站点只自动尝试一次」。
 */
import { originOf } from "../../lib/url.js";

export const ICON_LIMITS = Object.freeze({
  maxEntries: 120,
  maxTotalChars: 4 * 1024 * 1024,
  maxDataUrlChars: 200 * 1024,
  maxFileBytes: 128 * 1024,
  fetchTimeoutMs: 8000,
  decodeTimeoutMs: 3000
});

/** 站点自带的图标候选地址。不经过任何第三方图标服务，避免把快捷方式名单发出去 */
export function faviconCandidates(url) {
  const origin = originOf(url);
  if (!origin) return [];
  return [`${origin}/favicon.ico`, `${origin}/favicon.png`, `${origin}/apple-touch-icon.png`];
}

export function isUsableIconDataUrl(value) {
  return typeof value === "string"
    && value.length <= ICON_LIMITS.maxDataUrlChars
    && /^data:image\/[a-z0-9.+-]+;base64,/i.test(value);
}

/** 清洗缓存：过滤损坏 / 超长 / 非法条目 */
export function sanitizeIconCache(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result = {};
  let count = 0;
  for (const [origin, entry] of Object.entries(raw)) {
    if (count >= ICON_LIMITS.maxEntries) break;
    if (!/^https?:\/\//i.test(origin) || !entry || typeof entry !== "object") continue;
    const fetchedAt = Number(entry.fetchedAt) || 0;
    if (entry.status === "ok" && isUsableIconDataUrl(entry.dataUrl)) {
      result[origin] = {
        status: "ok",
        dataUrl: entry.dataUrl,
        sourceUrl: typeof entry.sourceUrl === "string" ? entry.sourceUrl : "",
        fetchedAt
      };
      count += 1;
    } else if (entry.status === "failed") {
      result[origin] = { status: "failed", fetchedAt };
      count += 1;
    }
  }
  return result;
}

/**
 * 合并其它标签页写入的缓存：只接收「本地没有」或「比本地新」的条目。
 * 不整体替换，避免并发写入的中间状态把刚取到的图标刷掉。没有变化时返回 current 本身。
 */
export function mergeIconCache(current, incoming) {
  let merged = current;
  for (const [origin, entry] of Object.entries(incoming)) {
    const existing = current[origin];
    if (existing && (entry.fetchedAt || 0) <= (existing.fetchedAt || 0)) continue;
    if (merged === current) merged = { ...current };
    merged[origin] = entry;
  }
  return merged;
}

/** 控制缓存体积：超出条数或总大小后淘汰最早写入的条目 */
export function trimIconCache(cache) {
  const sizeOf = (entry) => (entry.status === "ok" ? entry.dataUrl.length : 0);
  const entries = Object.entries(cache).sort((a, b) => (a[1].fetchedAt || 0) - (b[1].fetchedAt || 0));
  let total = entries.reduce((sum, [, entry]) => sum + sizeOf(entry), 0);
  while (entries.length > ICON_LIMITS.maxEntries || total > ICON_LIMITS.maxTotalChars) {
    const [, entry] = entries.shift();
    total -= sizeOf(entry);
  }
  return Object.fromEntries(entries);
}

/** 按文件头判断图片 MIME（不少站点的 content-type 并不可靠）。认不出返回空串 */
export function sniffImageMime(bytes) {
  if (!bytes || bytes.length < 4) return "";
  const startsWith = (...signature) => signature.every((byte, index) => bytes[index] === byte);
  if (startsWith(0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (startsWith(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (startsWith(0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (startsWith(0x42, 0x4d)) return "image/bmp";
  if (startsWith(0x00, 0x00, 0x01, 0x00) || startsWith(0x00, 0x00, 0x02, 0x00)) return "image/x-icon";
  if (bytes.length >= 12 && startsWith(0x52, 0x49, 0x46, 0x46)
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  const head = new TextDecoder("utf-8", { fatal: false })
    .decode(bytes.subarray(0, Math.min(bytes.length, 512)))
    .trimStart();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "image/svg+xml";
  return "";
}
