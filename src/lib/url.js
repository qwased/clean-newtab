/** 网址相关的纯函数，不依赖 DOM / chrome API，可直接在 Node 中测试。 */

/** 本地 / 内网地址（这类地址默认走 http，其余域名走 https） */
export function isLocalHostname(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const [a, b] = host.split(".").map(Number);
    if (a === 127 || a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

/** 补全协议头：已有 http(s) 原样返回；本地 / 内网地址补 http，其余补 https */
export function normalizeUrl(rawUrl) {
  const trimmed = String(rawUrl == null ? "" : rawUrl).trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const bare = trimmed.replace(/^\/+/, "");
  const hostPart = bare.split(/[/?#]/)[0].replace(/^[^@]*@/, "").split(":")[0];
  return `${isLocalHostname(hostPart) ? "http" : "https"}://${bare}`;
}

/** 是否为可以安全跳转的 http(s) 地址（挡住 "https://" 这类残缺输入） */
export function isValidHttpUrl(url) {
  if (typeof url !== "string" || !url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

/** 规范化并校验，无效时返回空串 */
export function toHttpUrl(rawUrl) {
  const normalized = normalizeUrl(rawUrl);
  return isValidHttpUrl(normalized) ? normalized : "";
}

/** 域名；解析失败时原样返回输入 */
export function hostnameOf(url) {
  try {
    return new URL(normalizeUrl(url)).hostname;
  } catch {
    return String(url || "");
  }
}

/** 站点 origin（协议 + 域名 + 端口）；解析失败返回空串 */
export function originOf(url) {
  try {
    return new URL(normalizeUrl(url)).origin;
  } catch {
    return "";
  }
}

/** 搜索框里的输入看起来是否像网址（是则直达，否则交给搜索引擎） */
export function looksLikeUrl(text) {
  const value = String(text || "").trim();
  if (/^https?:\/\//i.test(value)) return true;
  // localhost / 内网 IP 也算网址，方便直达本地开发服务
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/\S*)?$/i.test(value)) return true;
  // 普通域名，允许带端口与路径，例如 example.com:8080/docs
  return /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+(:\d+)?(\/\S*)?$/.test(value);
}
