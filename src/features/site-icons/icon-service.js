import { Emitter } from "../../core/emitter.js";
import { withTimeout } from "../../lib/net.js";
import { originOf } from "../../lib/url.js";
import {
  ICON_LIMITS,
  faviconCandidates,
  isUsableIconDataUrl,
  mergeIconCache,
  sanitizeIconCache,
  sniffImageMime,
  trimIconCache
} from "./icon-model.js";

const KEY = "iconCache";

/**
 * 站点图标服务：直接向站点自身请求图标，转成 data URL 后缓存在本地。
 *
 * 请求策略（隐私与流量优先）：
 * - 每个站点只在「完全没有缓存」时自动请求一次；成功、失败都会记入缓存
 * - 之后刷新页面、重启浏览器都不再自动请求
 * - 只有用户在编辑弹窗里点「刷新图标」才会强制重新获取
 *
 * 事件：change -> origin（某个站点的图标变了）；origin 为 null 表示整体变化（其它标签页同步）
 */
export class IconService extends Emitter {
  #store;
  #inflight = new Map();

  constructor(store) {
    super();
    this.#store = store;
    store.define(KEY, { fallback: {}, sanitize: sanitizeIconCache, merge: mergeIconCache });
    store.onExternalChange(KEY, () => this.emit("change", null));
  }

  /** 读取某个网址对应站点的缓存条目；没有缓存返回 null */
  get(url) {
    const origin = originOf(url);
    return (origin && this.#cache[origin]) || null;
  }

  /** 保证该站点有缓存；已有成功或失败记录时不发任何请求 */
  ensure(url) {
    const origin = originOf(url);
    if (!origin || this.#cache[origin]) return;
    this.#request(origin, url);
  }

  /** 忽略缓存强制重新获取（「刷新图标」按钮），返回最新的缓存条目 */
  refresh(url) {
    const origin = originOf(url);
    if (!origin) return Promise.resolve(null);
    return this.#request(origin, url);
  }

  /** 缓存的图片渲染失败时调用：丢弃这条缓存并重新获取一次 */
  reportBroken(url, dataUrl) {
    const origin = originOf(url);
    const entry = origin && this.#cache[origin];
    if (!entry || entry.dataUrl !== dataUrl) return;
    const next = { ...this.#cache };
    delete next[origin];
    this.#save(next);
    this.emit("change", origin);
    this.#request(origin, url);
  }

  get #cache() {
    return this.#store.get(KEY);
  }

  /** 同一站点的并发请求合并成一个 */
  #request(origin, url) {
    const pending = this.#inflight.get(origin);
    if (pending) return pending;
    const task = this.#fetchAndCache(origin, url)
      .catch(() => null)
      .finally(() => this.#inflight.delete(origin));
    this.#inflight.set(origin, task);
    return task;
  }

  async #fetchAndCache(origin, url) {
    const found = await this.#fetchFirstUsable(faviconCandidates(url));
    const entry = found
      ? { status: "ok", dataUrl: found.dataUrl, sourceUrl: found.sourceUrl, fetchedAt: Date.now() }
      : { status: "failed", fetchedAt: Date.now() };
    await this.#save(trimIconCache({ ...this.#cache, [origin]: entry }));
    this.emit("change", origin);
    return entry;
  }

  /** 依次尝试候选地址，所有候选共用一个总超时 */
  async #fetchFirstUsable(candidates) {
    try {
      return await withTimeout(ICON_LIMITS.fetchTimeoutMs, async (signal) => {
        for (const sourceUrl of candidates) {
          if (signal.aborted) break;
          const dataUrl = await fetchIconAsDataUrl(sourceUrl, signal);
          if (dataUrl) return { dataUrl, sourceUrl };
        }
        return null;
      });
    } catch {
      return null;
    }
  }

  /**
   * 调用方总是基于「当前内存里的整份缓存」生成新值，而 Store 会同步更新内存，
   * 所以多个站点并发完成时后写的一定包含先写的条目，不会互相覆盖。
   */
  #save(cache) {
    return this.#store.set(KEY, cache);
  }
}

/** 下载单个候选图标：校验状态码、体积、content-type，并实际解码一次 */
async function fetchIconAsDataUrl(sourceUrl, signal) {
  try {
    const response = await fetch(sourceUrl, {
      credentials: "omit",
      redirect: "follow",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal,
      headers: { Accept: "image/*,*/*;q=0.8" }
    });
    if (!response.ok) return "";
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (/text\/|html|json/.test(contentType)) return "";
    if (Number(response.headers.get("content-length") || 0) > ICON_LIMITS.maxFileBytes) return "";
    const blob = await response.blob();
    if (blob.size < 8 || blob.size > ICON_LIMITS.maxFileBytes) return "";
    if (!(await canDecodeImage(blob))) return "";
    return await blobToDataUrl(blob);
  } catch {
    return "";
  }
}

/** 用 Image 实际解码一次，挡住「200 + HTML 错误页」或伪装成图片的响应 */
function canDecodeImage(blob) {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(blob);
    const probe = new Image();
    const finish = (ok) => {
      clearTimeout(timer);
      probe.onload = null;
      probe.onerror = null;
      URL.revokeObjectURL(objectUrl);
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), ICON_LIMITS.decodeTimeoutMs);
    probe.onload = () => finish(true);
    probe.onerror = () => finish(false);
    probe.src = objectUrl;
  });
}

/** 转成带正确 MIME 的 data URL，供本地缓存与离线渲染 */
async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const mime = sniffImageMime(bytes) || (/^image\//i.test(blob.type || "") ? blob.type : "");
  if (!mime) return "";
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  const dataUrl = `data:${mime};base64,${btoa(binary)}`;
  return isUsableIconDataUrl(dataUrl) ? dataUrl : "";
}
