/** 文本处理的纯函数。 */

/**
 * 按字符（而不是 UTF-16 码元）截断，避免把 emoji 截成半个；超长时末尾加省略号。
 * collapseWhitespace 会先把连续空白折叠成一个空格。
 */
export function clampText(value, maxLength, { collapseWhitespace = false } = {}) {
  let text = String(value == null ? "" : value);
  if (collapseWhitespace) text = text.replace(/\s+/g, " ").trim();
  if (!(maxLength > 0)) return text;
  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;
  return `${chars.slice(0, maxLength - 1).join("").trimEnd()}…`;
}

/** 稳定的字符串小哈希，用来给字母徽章挑颜色 */
export function hashText(value) {
  const text = String(value == null ? "" : value);
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash << 5) - hash + text.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

/** 首字符（按 Unicode 字符取并转大写），全空时返回 fallback */
export function initialOf(value, fallback = "·") {
  const chars = Array.from(String(value == null ? "" : value).trim());
  return (chars[0] || fallback).toUpperCase();
}

export function formatBytes(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 ** 3) return `${(size / 1024 ** 2).toFixed(1)} MB`;
  return `${(size / 1024 ** 3).toFixed(2)} GB`;
}

export function pad2(value) {
  return String(value).padStart(2, "0");
}
