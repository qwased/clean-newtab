/**
 * 存储适配层：把 chrome.storage 与 Web Storage 统一成同一个接口。
 *
 *   area.get(defaults)  -> Promise<object>   缺失的键返回 defaults 里的值
 *   area.set(patch)     -> Promise<void>  写入失败时警告并保留现有行为
 *   area.setChecked(patch) -> Promise<void> 写入失败时抛出，用于安装等需要确认落盘的操作
 *   area.remove(key)    -> Promise<void>
 *   area.onChange(fn)   fn(patch) 在「任意上下文」写入后触发（含当前页面自己）
 *
 * 扩展环境使用 chrome.storage；直接用浏览器打开 newtab.html 调试时
 * 自动退化为 localStorage / sessionStorage，业务代码不需要关心差别。
 */

const WEB_PREFIX = "newtab:";

class ChromeArea {
  #area;
  #name;

  constructor(name) {
    this.#name = name;
    this.#area = chrome.storage[name];
  }

  async get(defaults) {
    try {
      return (await this.#area.get(defaults)) || { ...defaults };
    } catch (err) {
      console.warn(`[storage] 读取 ${this.#name} 失败:`, err);
      return { ...defaults };
    }
  }

  async set(patch) {
    try {
      await this.setChecked(patch);
    } catch (err) {
      console.warn(`[storage] 写入 ${this.#name} 失败:`, err);
    }
  }

  async setChecked(patch) {
    await this.#area.set(patch);
  }

  async remove(key) {
    try {
      await this.#area.remove(key);
    } catch (err) {
      console.warn(`[storage] 删除 ${this.#name} 失败:`, err);
    }
  }

  onChange(listener) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== this.#name || !changes) return;
      const patch = {};
      for (const [key, change] of Object.entries(changes)) patch[key] = change.newValue;
      listener(patch);
    });
  }
}

class WebArea {
  #backend;

  constructor(backend) {
    this.#backend = backend;
  }

  async get(defaults) {
    const result = {};
    for (const [key, fallback] of Object.entries(defaults)) {
      result[key] = this.#read(key, fallback);
    }
    return result;
  }

  async set(patch) {
    for (const [key, value] of Object.entries(patch)) {
      try {
        this.#backend.setItem(WEB_PREFIX + key, JSON.stringify(value));
      } catch (err) {
        console.warn("[storage] Web Storage 写入失败:", err);
      }
    }
  }

  async setChecked(patch) {
    for (const [key, value] of Object.entries(patch)) {
      this.#backend.setItem(WEB_PREFIX + key, JSON.stringify(value));
    }
  }

  async remove(key) {
    try {
      this.#backend.removeItem(WEB_PREFIX + key);
    } catch {
      // 删除失败不影响主流程
    }
  }

  onChange(listener) {
    // storage 事件只在「其它」同源页面写入时触发，正好用于多标签页同步
    window.addEventListener("storage", (event) => {
      if (event.storageArea !== this.#backend || !event.key || !event.key.startsWith(WEB_PREFIX)) return;
      const key = event.key.slice(WEB_PREFIX.length);
      listener({ [key]: this.#parse(event.newValue, undefined) });
    });
  }

  #read(key, fallback) {
    try {
      return this.#parse(this.#backend.getItem(WEB_PREFIX + key), fallback);
    } catch {
      return fallback;
    }
  }

  #parse(raw, fallback) {
    if (raw === null || raw === undefined) return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      // 本地值损坏时回退到默认值，避免整个页面打不开
      return fallback;
    }
  }
}

function hasChromeArea(name) {
  return typeof chrome !== "undefined" && Boolean(chrome.storage && chrome.storage[name]);
}

/** 持久存储：配置、快捷方式、图标缓存等 */
export function createPersistentArea() {
  return hasChromeArea("local") ? new ChromeArea("local") : new WebArea(localStorage);
}

/** 会话存储：浏览器关闭即清空，用于「本次会话内选中的搜索引擎」 */
export function createSessionArea() {
  return hasChromeArea("session") ? new ChromeArea("session") : new WebArea(sessionStorage);
}
