import { UserError, toUserMessage } from "../../lib/errors.js";
import { withTimeout } from "../../lib/net.js";
import {
  INDEX_MIN_ENTRIES,
  INDEX_TTL_MS,
  INDEX_URLS,
  parseIndexMarkdown,
  sanitizeIndexEntries
} from "./wallpaper-model.js";

const CACHE_KEY = "wallpaperIndexCache";
const FETCH_TIMEOUT_MS = 20000;

/**
 * 壁纸索引：全部可选壁纸的列表。
 * 从网络下载后缓存在本地 12 小时；断网时退回使用过期的缓存。
 */
export class WallpaperIndex {
  #store;
  #entries = null;
  #loading = null;

  constructor(store) {
    this.#store = store;
  }

  /** 已加载的条目；还没加载过时为 null */
  get entries() {
    return this.#entries;
  }

  /** 释放内存中的索引列表（已缓存在存储中的副本不受影响） */
  release() {
    if (!this.#loading) this.#entries = null;
  }

  /**
   * 加载索引。并发调用共用同一次加载。
   * @param {{ force?: boolean }} options force 为 true 时忽略缓存重新下载
   * @returns {Promise<{ entries: object[], stale: boolean }>} stale 表示网络不可用、用的是过期缓存
   * @throws {UserError} 网络失败且没有任何缓存可用时抛出
   */
  load({ force = false } = {}) {
    if (this.#entries && !force) return Promise.resolve({ entries: this.#entries, stale: false });
    this.#loading ??= this.#load(force).finally(() => {
      this.#loading = null;
    });
    return this.#loading;
  }

  async #load(force) {
    const cached = await this.#store.readRaw(CACHE_KEY);
    const cachedEntries = sanitizeIndexEntries(cached?.entries);
    const cacheAge = Date.now() - (Number(cached?.fetchedAt) || 0);
    if (!force && cachedEntries.length && cacheAge < INDEX_TTL_MS) {
      this.#entries = cachedEntries;
      return { entries: cachedEntries, stale: false };
    }

    let lastError = null;
    for (const url of INDEX_URLS) {
      try {
        const entries = await downloadIndex(url);
        this.#entries = entries;
        // 缓存写入失败不影响本次使用
        this.#store.writeRaw(CACHE_KEY, { fetchedAt: Date.now(), entries }).catch(() => {});
        return { entries, stale: false };
      } catch (err) {
        lastError = err;
      }
    }

    if (cachedEntries.length) {
      this.#entries = cachedEntries;
      return { entries: cachedEntries, stale: true };
    }
    throw new UserError(toUserMessage(lastError, {
      fallback: "壁纸列表加载失败，请检查网络后重试",
      timeout: "壁纸列表加载超时，请稍后重试"
    }));
  }
}

async function downloadIndex(url) {
  const text = await withTimeout(FETCH_TIMEOUT_MS, async (signal) => {
    const response = await fetch(url, { cache: "no-cache", signal });
    if (!response.ok) throw new UserError(`壁纸列表请求失败（HTTP ${response.status}）`);
    return response.text();
  });
  const entries = parseIndexMarkdown(text);
  if (entries.length < INDEX_MIN_ENTRIES) throw new UserError("壁纸列表格式无法识别");
  return entries;
}
