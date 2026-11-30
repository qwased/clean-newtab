import { Emitter } from "./emitter.js";

/**
 * Store：带「数据清洗」与「多标签页同步」的键值仓库。
 *
 * - 每个功能模块用 define() 声明自己拥有的键：默认值 + 清洗函数。
 *   读入（启动、其它标签页写入）的数据一律先清洗，业务代码拿到的永远是合法值。
 * - get() 同步读取内存值；set()/patch() 先改内存再落盘。
 * - onExternalChange() 只在「别的标签页」改了数据时触发，
 *   当前页面自己的写入不会回声，避免视图重复刷新。
 */
export class Store {
  #area;
  #defs = new Map();
  #values = new Map();
  #pendingWrites = new Map();
  #emitter = new Emitter();

  /** @param area 见 core/storage.js 的存储适配器 */
  constructor(area) {
    this.#area = area;
  }

  /**
   * 声明一个键。
   * @param {string} key
   * @param {{ fallback: any, sanitize?: (raw: any) => any, merge?: (current: any, incoming: any) => any }} def
   *   merge：外部写入时把新值并入当前值（用于图标缓存这类「只增不减」的数据）
   */
  define(key, { fallback, sanitize = (value) => value, merge = null }) {
    if (this.#defs.has(key)) throw new Error(`存储键重复定义：${key}`);
    this.#defs.set(key, { fallback, sanitize, merge });
    return this;
  }

  /** 一次性读入全部已声明的键，并开始监听外部变化 */
  async load() {
    const defaults = {};
    for (const [key, def] of this.#defs) defaults[key] = def.fallback;
    const raw = await this.#area.get(defaults);
    for (const [key, def] of this.#defs) {
      this.#values.set(key, def.sanitize(raw[key] === undefined ? def.fallback : raw[key]));
    }
    this.#area.onChange((patch) => this.#handleExternal(patch));
  }

  get(key) {
    this.#def(key);
    return this.#values.get(key);
  }

  set(key, value) {
    return this.patch({ [key]: value });
  }

  /** 同时写入多个键（内存立即生效，返回的 Promise 在落盘后完成） */
  async patch(patch) {
    const keys = Object.keys(patch);
    for (const key of keys) {
      this.#def(key);
      this.#values.set(key, patch[key]);
      this.#pendingWrites.set(key, (this.#pendingWrites.get(key) || 0) + 1);
    }
    try {
      await this.#area.set(patch);
    } finally {
      for (const key of keys) this.#pendingWrites.set(key, this.#pendingWrites.get(key) - 1);
    }
  }

  /** 落盘成功后才提交内存；失败时保留原值并抛出，供安装、卸载等确认型操作使用。 */
  async commitChecked(patch) {
    const keys = Object.keys(patch);
    const sanitized = {};
    for (const key of keys) {
      const def = this.#def(key);
      sanitized[key] = def.sanitize(patch[key]);
      this.#pendingWrites.set(key, (this.#pendingWrites.get(key) || 0) + 1);
    }
    try {
      await this.#area.setChecked(sanitized);
      for (const key of keys) this.#values.set(key, sanitized[key]);
    } finally {
      for (const key of keys) this.#pendingWrites.set(key, this.#pendingWrites.get(key) - 1);
    }
  }

  /** 绕过内存，从磁盘重新读取一个键（用于跨标签页竞争敏感的数据，例如壁纸轮换计时） */
  async reload(key) {
    const def = this.#def(key);
    const raw = await this.#area.get({ [key]: def.fallback });
    const value = def.sanitize(raw[key] === undefined ? def.fallback : raw[key]);
    this.#values.set(key, value);
    return value;
  }

  /** 订阅「其它标签页」对某个键的修改，返回取消订阅函数 */
  onExternalChange(key, listener) {
    this.#def(key);
    return this.#emitter.on(key, listener);
  }

  /** 读写不进内存、不参与同步的大块数据（例如壁纸索引缓存），按需懒加载 */
  async readRaw(key, fallback = null) {
    const raw = await this.#area.get({ [key]: fallback });
    return raw[key] === undefined ? fallback : raw[key];
  }

  writeRaw(key, value) {
    return this.#area.set({ [key]: value });
  }

  #def(key) {
    const def = this.#defs.get(key);
    if (!def) throw new Error(`未声明的存储键：${key}`);
    return def;
  }

  #handleExternal(patch) {
    for (const [key, rawValue] of Object.entries(patch)) {
      const def = this.#defs.get(key);
      if (!def) continue;
      // 自己的写入还没落盘时收到的通知多半是回声；即便不是，稍后也会被本次写入覆盖
      if (!def.merge && this.#pendingWrites.get(key) > 0) continue;

      const current = this.#values.get(key);
      let next = def.sanitize(rawValue === undefined ? def.fallback : rawValue);
      if (def.merge) next = def.merge(current, next);
      if (next === current || JSON.stringify(next) === JSON.stringify(current)) continue;

      this.#values.set(key, next);
      this.#emitter.emit(key, next);
    }
  }
}
