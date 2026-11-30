import { Emitter } from "../../core/emitter.js";
import {
  LAYOUT_MODULES,
  clampModuleSize,
  createDefaultLayout,
  extractHiddenModules,
  isValidPluginId,
  sanitizeLayout,
  sanitizePosition
} from "./layout-model.js";

const KEY = "layout";
const BOOT_HINT_KEY = "newtab:appearance";
const HIDE_DATASET_KEYS = Object.freeze({
  clock: "hideClock",
  search: "hideSearch",
  shortcuts: "hideShortcuts"
});
const DEFAULT_POSITION = Object.freeze({ mode: "flow", xPct: 0, yPct: 0 });

function isPlainRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readBootHint() {
  try {
    if (typeof localStorage === "undefined") return {};
    const parsed = JSON.parse(localStorage.getItem(BOOT_HINT_KEY) || "null");
    return isPlainRecord(parsed) ? parsed : {};
  } catch {
    // 无 localStorage 或 JSON 损坏时退回空对象，不影响主流程
    return {};
  }
}

function writeBootHint(patch) {
  try {
    if (typeof localStorage === "undefined") return;
    const existing = readBootHint();
    localStorage.setItem(BOOT_HINT_KEY, JSON.stringify({ ...existing, ...patch }));
  } catch {
    // 写不进去只是下次首帧可能闪一下，不影响主流程
  }
}

/**
 * 布局服务：管理三大内置模块（开关、尺寸、样式、位置）与插件自由定位，
 * 并同步首帧防闪现提示（localStorage["newtab:appearance"].hiddenModules 与 <html> data-hide-*）。
 *
 * 事件：change -> { state, external }
 */
export class LayoutService extends Emitter {
  #store;
  #previewSizes = new Map();

  constructor(store) {
    super();
    this.#store = store;
    store.define(KEY, { fallback: createDefaultLayout(), sanitize: sanitizeLayout });
    store.onExternalChange(KEY, () => {
      this.#previewSizes.clear();
      this.#syncHint();
      this.emit("change", { state: this.state, external: true });
    });
  }

  /** store.load() 后调用，立即同步首帧提示和根元素隐藏属性。 */
  init() {
    this.#syncHint();
  }

  get state() {
    const persisted = this.#store.get(KEY);
    if (!this.#previewSizes.size) return persisted;
    const modules = { ...persisted.modules };
    for (const [id, size] of this.#previewSizes) {
      if (modules[id]) {
        modules[id] = { ...modules[id], size };
      }
    }
    return { ...persisted, modules };
  }

  /** 读取完整布局状态。 */
  getState() {
    return this.state;
  }

  /** 读取指定内置模块配置；非法模块名返回 null。 */
  getModule(id) {
    if (!LAYOUT_MODULES.includes(id)) return null;
    return this.state.modules[id];
  }

  /** 判断内置模块是否启用。 */
  isModuleEnabled(id) {
    const mod = this.getModule(id);
    return mod ? mod.enabled : false;
  }

  /** 读取插件布局配置；未单独配置时返回默认流式位置，非法 ID 返回 null。 */
  getPluginLayout(pluginId) {
    if (!isValidPluginId(pluginId)) return null;
    const persisted = this.#store.get(KEY);
    if (Object.hasOwn(persisted.plugins, pluginId)) {
      return persisted.plugins[pluginId];
    }
    return { position: { ...DEFAULT_POSITION } };
  }

  /** 切换内置模块「加载并显示」开关。 */
  setModuleEnabled(id, enabled) {
    if (!LAYOUT_MODULES.includes(id)) return Promise.resolve();
    const current = this.#store.get(KEY);
    const nextEnabled = Boolean(enabled);
    if (current.modules[id].enabled === nextEnabled) return Promise.resolve();
    const next = {
      ...current,
      modules: {
        ...current.modules,
        [id]: { ...current.modules[id], enabled: nextEnabled }
      }
    };
    return this.#commit(next);
  }

  /** 拖动滑杆时的尺寸实时预览：仅更新内存视图并发出 change，不写存储。 */
  previewModuleSize(id, patch) {
    if (!LAYOUT_MODULES.includes(id) || !isPlainRecord(patch)) return;
    const base = this.#store.get(KEY).modules[id];
    const prevEffective = this.#previewSizes.get(id) ?? base.size;
    const nextSize = clampModuleSize(id, { ...prevEffective, ...patch });
    if (JSON.stringify(nextSize) === JSON.stringify(prevEffective)) return;
    if (JSON.stringify(nextSize) === JSON.stringify(base.size)) {
      this.#previewSizes.delete(id);
    } else {
      this.#previewSizes.set(id, nextSize);
    }
    this.emit("change", { state: this.state, external: false });
  }

  /** 清除未提交的尺寸预览（传模块 ID 只清单个，省略则清空全部）。 */
  clearPreview(id = null) {
    const changed = id ? this.#previewSizes.delete(id) : this.#previewSizes.size > 0;
    if (!id) this.#previewSizes.clear();
    if (changed) this.emit("change", { state: this.state, external: false });
  }

  /** 更新内置模块尺寸（支持局部补丁并自动夹取范围）。 */
  updateModuleSize(id, patch) {
    if (!LAYOUT_MODULES.includes(id) || !isPlainRecord(patch)) return Promise.resolve();
    const current = this.#store.get(KEY);
    const mod = current.modules[id];
    const nextSize = clampModuleSize(id, { ...mod.size, ...patch });
    const hadPreview = this.#previewSizes.delete(id);
    if (JSON.stringify(nextSize) === JSON.stringify(mod.size)) {
      if (hadPreview) this.emit("change", { state: this.state, external: false });
      return Promise.resolve();
    }
    const next = {
      ...current,
      modules: {
        ...current.modules,
        [id]: { ...mod, size: nextSize }
      }
    };
    return this.#commit(next);
  }

  /** 更新内置模块样式（经 sanitizeLayout 校验枚举和布尔值）。 */
  updateModuleStyle(id, patch) {
    if (!LAYOUT_MODULES.includes(id) || !isPlainRecord(patch)) return Promise.resolve();
    const current = this.#store.get(KEY);
    const mod = current.modules[id];
    const candidate = sanitizeLayout({
      ...current,
      modules: {
        ...current.modules,
        [id]: { ...mod, style: { ...mod.style, ...patch } }
      }
    });
    if (JSON.stringify(candidate.modules[id].style) === JSON.stringify(mod.style)) {
      return Promise.resolve();
    }
    return this.#commit(candidate);
  }

  /** 设置内置模块定位（支持局部或完整 PositionConfig）。 */
  setModulePosition(id, position) {
    if (!LAYOUT_MODULES.includes(id) || !isPlainRecord(position)) return Promise.resolve();
    const current = this.#store.get(KEY);
    const mod = current.modules[id];
    const nextPosition = sanitizePosition({ ...mod.position, ...position });
    if (JSON.stringify(nextPosition) === JSON.stringify(mod.position)) return Promise.resolve();
    const next = {
      ...current,
      modules: {
        ...current.modules,
        [id]: { ...mod, position: nextPosition }
      }
    };
    return this.#commit(next);
  }

  /** 重置内置模块位置为默认流式居中。 */
  resetModulePosition(id) {
    return this.setModulePosition(id, { ...DEFAULT_POSITION });
  }

  /** 重置单个内置模块的全部配置（开关、尺寸、样式、位置）。 */
  resetModule(id) {
    if (!LAYOUT_MODULES.includes(id)) return Promise.resolve();
    const current = this.#store.get(KEY);
    const defaults = createDefaultLayout().modules[id];
    const hadPreview = this.#previewSizes.delete(id);
    if (JSON.stringify(current.modules[id]) === JSON.stringify(defaults)) {
      if (hadPreview) this.emit("change", { state: this.state, external: false });
      return Promise.resolve();
    }
    const next = {
      ...current,
      modules: {
        ...current.modules,
        [id]: defaults
      }
    };
    return this.#commit(next);
  }

  /** 设置自定义插件的定位配置。 */
  setPluginPosition(pluginId, position) {
    if (!isValidPluginId(pluginId) || !isPlainRecord(position)) return Promise.resolve();
    const current = this.#store.get(KEY);
    const prev = this.getPluginLayout(pluginId);
    const nextPosition = sanitizePosition({ ...prev.position, ...position });
    const nextEntry = {
      position: nextPosition,
      ...(prev.size ? { size: prev.size } : {})
    };
    if (Object.hasOwn(current.plugins, pluginId)
      && JSON.stringify(current.plugins[pluginId]) === JSON.stringify(nextEntry)) {
      return Promise.resolve();
    }
    const nextPlugins = { ...current.plugins };
    Object.defineProperty(nextPlugins, pluginId, {
      value: nextEntry,
      enumerable: true,
      writable: true,
      configurable: true
    });
    return this.#commit({ ...current, plugins: nextPlugins });
  }

  /** 设置或清除自定义插件的覆盖宽度（传 null / {} 可清除宽度覆盖）。 */
  setPluginSize(pluginId, size) {
    if (!isValidPluginId(pluginId)) return Promise.resolve();
    const current = this.#store.get(KEY);
    const prev = this.getPluginLayout(pluginId);
    const nextPlugins = { ...current.plugins };
    const hasWidth = isPlainRecord(size) && size.widthPct !== undefined && size.widthPct !== null;

    if (!hasWidth) {
      if (prev.position.mode === "flow" && prev.position.xPct === 0 && prev.position.yPct === 0) {
        if (!Object.hasOwn(nextPlugins, pluginId)) return Promise.resolve();
        delete nextPlugins[pluginId];
        return this.#commit({ ...current, plugins: nextPlugins });
      }
      const nextEntry = { position: prev.position };
      if (Object.hasOwn(current.plugins, pluginId)
        && JSON.stringify(current.plugins[pluginId]) === JSON.stringify(nextEntry)) {
        return Promise.resolve();
      }
      Object.defineProperty(nextPlugins, pluginId, {
        value: nextEntry,
        enumerable: true,
        writable: true,
        configurable: true
      });
      return this.#commit({ ...current, plugins: nextPlugins });
    }

    const sanitized = sanitizeLayout({
      ...current,
      plugins: {
        ...current.plugins,
        [pluginId]: { position: prev.position, size: { widthPct: size.widthPct } }
      }
    });
    const nextEntry = sanitized.plugins[pluginId];
    if (Object.hasOwn(current.plugins, pluginId)
      && JSON.stringify(current.plugins[pluginId]) === JSON.stringify(nextEntry)) {
      return Promise.resolve();
    }
    return this.#commit(sanitized);
  }

  /** 将自定义插件恢复到默认槽位（保留已有尺寸覆盖；无覆盖时从 plugins 映射中移除）。 */
  resetPluginPosition(pluginId) {
    if (!isValidPluginId(pluginId)) return Promise.resolve();
    const current = this.#store.get(KEY);
    if (!Object.hasOwn(current.plugins, pluginId)) return Promise.resolve();
    const prev = current.plugins[pluginId];
    const nextPlugins = { ...current.plugins };
    if (prev.size) {
      Object.defineProperty(nextPlugins, pluginId, {
        value: { position: { ...DEFAULT_POSITION }, size: prev.size },
        enumerable: true,
        writable: true,
        configurable: true
      });
    } else {
      delete nextPlugins[pluginId];
    }
    if (JSON.stringify(current.plugins) === JSON.stringify(nextPlugins)) return Promise.resolve();
    return this.#commit({ ...current, plugins: nextPlugins });
  }

  /** 恢复全部内置模块与插件的默认位置、尺寸和样式。 */
  resetAll() {
    this.#previewSizes.clear();
    return this.#commit(createDefaultLayout());
  }

  // ---------- 备份参与者（见 features/backup/backup-service.js） ----------

  exportData() {
    return { layout: this.#store.get(KEY) };
  }

  async importData(data) {
    // v1 旧备份不含 layout 字段时跳过，保留当前布局设置
    if (!isPlainRecord(data) || !("layout" in data) || data.layout === undefined) return;
    this.#previewSizes.clear();
    await this.#commit(sanitizeLayout(data.layout), { external: true });
  }

  async reset() {
    this.#previewSizes.clear();
    await this.#commit(createDefaultLayout(), { external: true });
  }

  #commit(candidate, { external = false } = {}) {
    const sanitized = sanitizeLayout(candidate);
    const write = this.#store.set(KEY, sanitized);
    this.#syncHint();
    this.emit("change", { state: this.state, external });
    return write;
  }

  #syncHint() {
    const hiddenModules = extractHiddenModules(this.#store.get(KEY));
    if (typeof document !== "undefined" && document?.documentElement?.dataset) {
      const { dataset } = document.documentElement;
      for (const id of LAYOUT_MODULES) {
        const attrKey = HIDE_DATASET_KEYS[id];
        if (hiddenModules.includes(id)) {
          dataset[attrKey] = "1";
        } else {
          delete dataset[attrKey];
        }
      }
    }
    writeBootHint({ hiddenModules });
  }
}
