import { Emitter } from "../../core/emitter.js";
import { UserError, toUserMessage } from "../../lib/errors.js";
import { withTimeout } from "../../lib/net.js";
import { wallpaperFiles } from "./wallpaper-files.js";
import { WallpaperIndex } from "./wallpaper-index.js";
import {
  DEFAULT_RANDOM,
  fileNameFor,
  filterByYears,
  imageUrls,
  isRotationDue,
  pickRandom,
  sanitizeRandom,
  sanitizeRecord
} from "./wallpaper-model.js";

const KEY = { record: "wallpaper", random: "wallpaperRandom" };
const DOWNLOAD_TIMEOUT_MS = 60000;
/** 多久检查一次「是否该自动更换了」 */
const ROTATION_CHECK_MS = 60 * 1000;
/** 自动更换失败后的冷却时间，避免每分钟都去刷网络 */
const ROTATION_RETRY_MS = 5 * 60 * 1000;
const BUSY = Object.freeze({ ok: false, error: "壁纸正在处理中，请稍候" });

/**
 * 壁纸服务：当前壁纸、下载并应用、随机、每 24 小时自动更换。
 *
 * 事件：
 *   change    当前壁纸变了（current / imageUrl）
 *   settings  随机范围或自动更换设置变了（settings）
 *
 * 可能失败的操作返回 { ok: true, ... } | { ok: false, error }，不抛异常。
 */
export class WallpaperService extends Emitter {
  #store;
  #imageUrl = "";
  #busy = false;
  #retryAt = 0;
  #initialized = false;
  #rotationTimer = null;
  #abort = null;

  constructor(store) {
    super();
    this.#store = store;
    /** 壁纸索引（全部可选壁纸的列表） */
    this.index = new WallpaperIndex(store);
    store.define(KEY.record, { fallback: null, sanitize: sanitizeRecord });
    store.define(KEY.random, { fallback: DEFAULT_RANDOM, sanitize: sanitizeRandom });
    store.onExternalChange(KEY.record, () => this.#showStoredImage());
    store.onExternalChange(KEY.random, () => {
      this.emit("settings");
      this.#checkRotation();
    });
  }

  /** 恢复上次的壁纸，并开始定期检查自动更换 */
  async init() {
    if (this.#initialized) return;
    this.#initialized = true;
    this.#abort = new AbortController();
    await this.#showStoredImage();
    if (!this.#initialized) return;
    this.#rotationTimer = setInterval(() => this.#checkRotation(), ROTATION_CHECK_MS);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) this.#checkRotation();
    }, { signal: this.#abort.signal });
    // 启动时 store.load() 刚读完配置；未到期时跳过一次多余的 reload IPC
    if (isRotationDue(this.settings)) this.#checkRotation();
  }

  /** 释放定时器、事件监听与壁纸 object URL */
  dispose() {
    this.#initialized = false;
    clearInterval(this.#rotationTimer);
    this.#rotationTimer = null;
    this.#abort?.abort();
    this.#abort = null;
    this.#setImage(null);
    this.index.release();
  }

  // ---------- 读取 ----------

  /** 当前壁纸的记录 { id, date, title, file, savedAt }；未设置时为 null */
  get current() {
    return this.#store.get(KEY.record);
  }

  /** 当前壁纸图片的 object URL；未设置时为空串 */
  get imageUrl() {
    return this.#imageUrl;
  }

  /** 随机 / 自动更换设置 { enabled, startYear, endYear, lastChangedAt } */
  get settings() {
    return this.#store.get(KEY.random);
  }

  // ---------- 更换壁纸 ----------

  /** 下载索引条目对应的 4K 原图并设为壁纸 */
  async apply(entry) {
    if (this.#busy) return BUSY;
    this.#busy = true;
    try {
      const blob = await downloadImage(imageUrls(entry).image);
      const file = fileNameFor(entry);
      await wallpaperFiles.save(file, blob).catch(() => {
        throw new UserError("壁纸保存失败，可能是磁盘空间不足");
      });
      this.#setImage(blob);
      await this.#store.set(KEY.record, {
        id: entry.id,
        date: entry.date,
        title: entry.title,
        file,
        savedAt: Date.now()
      });
      await this.#restartRotationClock();
      this.emit("change");
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: toUserMessage(err, { fallback: "壁纸下载失败，请重试", timeout: "壁纸下载超时，请重试" })
      };
    } finally {
      this.#busy = false;
    }
  }

  /**
   * 在设定的年份范围内随机换一张。
   * automatic 为 true 表示由自动更换触发：下载前会确认其它标签页没有抢先换过，
   * 抢先换过则返回 { ok: false, skipped: true }。
   */
  async randomize({ automatic = false } = {}) {
    if (this.#busy) return BUSY;
    const clockBefore = this.settings.lastChangedAt;
    try {
      const { entries } = await this.index.load();
      // 加载索引可能要好几秒，期间别的标签页可能已经完成了这一轮更换
      if (automatic && (await this.#store.reload(KEY.random)).lastChangedAt !== clockBefore) {
        this.emit("settings");
        return { ok: false, skipped: true, error: "" };
      }
      const { startYear, endYear } = this.settings;
      const entry = pickRandom(filterByYears(entries, startYear, endYear), this.current?.id);
      if (!entry) {
        throw new UserError(startYear || endYear
          ? "所选年份范围内没有壁纸，请调整随机范围"
          : "壁纸列表为空，暂时无法随机");
      }
      const result = await this.apply(entry);
      return result.ok ? { ok: true, entry } : result;
    } catch (err) {
      return { ok: false, error: toUserMessage(err, { fallback: "随机壁纸失败，请稍后重试" }) };
    }
  }

  /** 取消壁纸，恢复默认背景；同时关闭自动更换 */
  async clear() {
    const hadWallpaper = Boolean(this.current);
    const hadRotation = this.settings.enabled;
    const write = this.#store.patch({
      [KEY.record]: null,
      [KEY.random]: { ...this.settings, enabled: false, lastChangedAt: 0 }
    });
    this.#setImage(null);
    this.emit("change");
    this.emit("settings");
    await write;
    return { hadWallpaper, hadRotation };
  }

  // ---------- 随机范围与自动更换 ----------

  /** 设置随机的年份范围；空串表示该侧不限，起止颠倒会自动交换 */
  async setRange(startYear, endYear) {
    const write = this.#store.set(KEY.random, sanitizeRandom({ ...this.settings, startYear, endYear }));
    this.emit("settings");
    await write;
  }

  /**
   * 开关「每 24 小时自动更换」。开启时如果已经到期（或从未更换过）会立刻随机一次。
   * @returns {Promise<{ changedNow: boolean }>} 是否当场换了一张
   */
  async setRotationEnabled(enabled) {
    const write = this.#store.set(KEY.random, { ...this.settings, enabled: Boolean(enabled) });
    this.emit("settings");
    await write;
    if (!isRotationDue(this.settings)) return { changedNow: false };
    const result = await this.randomize({ automatic: true });
    return { changedNow: result.ok };
  }

  // ---------- 本地文件 ----------

  /** 全部已下载的壁纸文件 */
  listFiles() {
    return wallpaperFiles.list();
  }

  /** 除当前壁纸以外的已下载文件 */
  async listUnusedFiles() {
    const keep = this.current?.file;
    return (await wallpaperFiles.list()).filter((file) => file.name !== keep);
  }

  /** 删除除当前壁纸以外的全部文件 */
  async cleanUnusedFiles() {
    const files = await this.listUnusedFiles();
    for (const file of files) await wallpaperFiles.remove(file.name);
    return { count: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0) };
  }

  // ---------- 备份参与者（见 features/backup/backup-service.js） ----------

  exportData() {
    return { wallpaperRandom: this.settings };
  }

  async importData(data) {
    if (data.wallpaperRandom === undefined) return;
    await this.#store.set(KEY.random, sanitizeRandom(data.wallpaperRandom));
    this.emit("settings");
    this.#checkRotation();
  }

  /** 恢复默认：取消壁纸与自动更换。已下载的文件保留，可在壁纸面板里清理 */
  async reset() {
    const write = this.#store.patch({ [KEY.record]: null, [KEY.random]: { ...DEFAULT_RANDOM } });
    this.#setImage(null);
    this.emit("change");
    this.emit("settings");
    await write;
  }

  // ---------- 内部 ----------

  /** 换上（或清掉）当前显示的图片，并释放上一张占用的内存 */
  #setImage(blob) {
    if (this.#imageUrl) URL.revokeObjectURL(this.#imageUrl);
    this.#imageUrl = blob ? URL.createObjectURL(blob) : "";
  }

  /** 按存储里的记录从本地文件加载图片（启动时、其它标签页换了壁纸时） */
  async #showStoredImage() {
    const record = this.current;
    const file = record ? await wallpaperFiles.load(record.file) : null;
    // 读文件期间记录又变了：这次结果作废，新的变更会再触发一次
    if (this.current !== record) return;
    if (record && !file) {
      // 记录还在但文件丢了（被清理 / 存储被回收）：当作没有设置壁纸
      await this.#store.set(KEY.record, null);
    }
    this.#setImage(file);
    this.emit("change");
  }

  /** 任何一次成功换壁纸都让 24 小时重新计时 */
  async #restartRotationClock() {
    // 先重新读盘：别的标签页可能刚改过范围或开关，不能用内存里的旧值覆盖
    const settings = await this.#store.reload(KEY.random);
    await this.#store.set(KEY.random, { ...settings, lastChangedAt: Date.now() });
    this.emit("settings");
  }

  async #checkRotation() {
    const settings = await this.#store.reload(KEY.random);
    if (!isRotationDue(settings) || this.#busy || Date.now() < this.#retryAt) return;
    const result = await this.randomize({ automatic: true });
    if (result.ok || result.skipped) return;
    this.#retryAt = Date.now() + ROTATION_RETRY_MS;
    console.warn("[wallpaper] 自动更换失败：", result.error);
  }
}

async function downloadImage(url) {
  return withTimeout(DOWNLOAD_TIMEOUT_MS, async (signal) => {
    const response = await fetch(url, { cache: "force-cache", signal });
    if (!response.ok) throw new UserError(`壁纸下载失败（HTTP ${response.status}）`);
    const blob = await response.blob();
    if (!blob.size) throw new UserError("下载到的壁纸是空文件");
    if (blob.type && !blob.type.startsWith("image/")) throw new UserError("下载到的内容不是图片");
    return blob;
  });
}
