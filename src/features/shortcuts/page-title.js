/** 读取网页标题：纯网络 + 解析逻辑，不涉及界面。 */
import { withTimeout } from "../../lib/net.js";

const TIMEOUT_MS = 7000;
/** 标题总在文档前部，只读前 512KB，避免超大页面拖垮内存 */
const MAX_BYTES = 512 * 1024;

/**
 * 读取目标页面的 <title>。
 * 超时、非 HTML、网络错误、被 signal 中止等情况一律返回空串，调用方不需要处理异常。
 */
export async function fetchPageTitle(url, signal = null) {
  try {
    return await withTimeout(TIMEOUT_MS, async (innerSignal) => {
      const response = await fetch(url, {
        credentials: "omit",
        redirect: "follow",
        referrerPolicy: "no-referrer",
        signal: innerSignal,
        headers: { Accept: "text/html,application/xhtml+xml" }
      });
      if (!response.ok) return "";
      const contentType = (response.headers.get("content-type") || "").toLowerCase();
      // 图片 / PDF / JSON 之类的非网页内容不取标题
      if (contentType && !contentType.includes("html") && !contentType.includes("xml")) return "";
      const bytes = await readLeadingBytes(response, MAX_BYTES);
      return extractHtmlTitle(decodeHtml(bytes, contentType));
    }, signal);
  } catch {
    return "";
  }
}

/** 只读取响应体的前 limit 字节，读够就主动断开 */
async function readLeadingBytes(response, limit) {
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (size < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
  } catch {
    // 读取中断（超时 / 断网）时，用已经拿到的部分继续解析
  } finally {
    reader.cancel().catch(() => {});
  }

  const bytes = new Uint8Array(Math.min(size, limit));
  let offset = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, bytes.length - offset);
    bytes.set(part, offset);
    offset += part.length;
    if (offset >= bytes.length) break;
  }
  return bytes;
}

/** 按响应头或 <meta charset> 声明的编码解码，兼容 GBK 等中文站点 */
export function decodeHtml(bytes, contentType = "") {
  let charset = /charset\s*=\s*"?([\w-]+)/i.exec(contentType)?.[1] || "";
  if (!charset) {
    const head = new TextDecoder("windows-1252").decode(bytes.subarray(0, 4096));
    charset = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] || "";
  }
  for (const label of [charset.toLowerCase(), "utf-8"]) {
    if (!label) continue;
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // 不认识的编码名，换下一个
    }
  }
  return "";
}

/** 从 HTML 中取出 <title> 文本（DOMParser 不会执行脚本，也不会加载子资源） */
export function extractHtmlTitle(html) {
  if (!html) return "";
  const doc = new DOMParser().parseFromString(html, "text/html");
  return (doc.querySelector("title")?.textContent || "").replace(/\s+/g, " ").trim();
}
