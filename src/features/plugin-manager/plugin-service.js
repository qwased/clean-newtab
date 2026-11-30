import { Emitter } from "../../core/emitter.js";
import { UserError, toUserMessage } from "../../lib/errors.js";
import {
  PLUGIN_LIMITS,
  defaultPluginSettings,
  isSafeJsonValue,
  isValidDataKey,
  jsonByteLength,
  normalizePluginPackage,
  normalizePluginSettings,
  permissionDiff,
  sanitizePluginDataMap,
  sanitizePluginPrefs,
  sanitizePluginRegistry,
  sanitizePluginSettingsMap
} from "./plugin-model.js";

const KEY = {
  registry: "pluginRegistry",
  settings: "pluginSettings",
  data: "pluginData",
  prefs: "pluginPrefs"
};

const clone = (value) => structuredClone(value);

/** 插件注册、授权、设置与私有数据的唯一入口；运行状态由 PluginHost 持有。 */
export class PluginService extends Emitter {
  #store;
  #files;
  #dataMirror = {};
  #settingsMirror = {};
  #dataQueues = new Map();

  constructor(store, files) {
    super();
    this.#store = store;
    this.#files = files;
    store.define(KEY.registry, { fallback: [], sanitize: sanitizePluginRegistry });
    store.define(KEY.settings, { fallback: {}, sanitize: sanitizePluginSettingsMap });
    store.define(KEY.data, { fallback: {}, sanitize: sanitizePluginDataMap });
    store.define(KEY.prefs, { fallback: { enabled: true }, sanitize: sanitizePluginPrefs });
    store.onExternalChange(KEY.registry, () => this.emit("change", { external: true }));
    store.onExternalChange(KEY.prefs, () => this.emit("change", { external: true }));
    store.onExternalChange(KEY.settings, (next) => this.#syncSettings(next));
    store.onExternalChange(KEY.data, (next) => this.#syncData(next));
  }

  /** store.load() 后调用；孤儿文件清理由后台空闲时完成，不阻塞首屏。 */
  init() {
    this.#dataMirror = clone(this.#store.get(KEY.data));
    this.#settingsMirror = clone(this.#store.get(KEY.settings));
    const runCleanup = () => {
      this.#files.cleanup(this.list).catch((error) => console.warn("[plugins] 清理旧文件失败:", error));
    };
    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(runCleanup, { timeout: 2000 });
    } else {
      setTimeout(runCleanup, 200);
    }
  }

  get list() {
    return this.#store.get(KEY.registry);
  }

  get globalEnabled() {
    return this.#store.get(KEY.prefs).enabled;
  }

  find(id) {
    return this.list.find((record) => record.id === id) || null;
  }

  async install(input) {
    const result = normalizePluginPackage(input);
    if (!result.ok) return result;
    const pkg = result.value;
    if (this.find(pkg.manifest.id)) return { ok: false, error: "相同 ID 的插件已安装，请使用更新" };
    if (this.list.length >= PLUGIN_LIMITS.installed) return { ok: false, error: "插件数量已达到上限" };
    let staged;
    try {
      staged = await this.#files.stage(pkg);
    } catch (error) {
      return { ok: false, error: toUserMessage(error, { fallback: "插件源码保存失败" }) };
    }
    const now = Date.now();
    const record = {
      id: pkg.manifest.id,
      manifest: pkg.manifest,
      installedAt: now,
      updatedAt: now,
      enabled: false,
      contentHash: staged.contentHash,
      grants: {
        permissions: [...pkg.manifest.permissions],
        hosts: [...pkg.manifest.hosts]
      }
    };
    try {
      await this.#store.commitChecked({ [KEY.registry]: [...this.list, record] });
    } catch (error) {
      await this.#files.discard(pkg.manifest.id, staged.contentHash).catch(() => {});
      return { ok: false, error: toUserMessage(error, { fallback: "插件注册信息保存失败" }) };
    }
    this.emit("change", { external: false });
    return { ok: true, record: this.find(pkg.manifest.id) };
  }

  async update(id, input) {
    const existing = this.find(id);
    if (!existing) return { ok: false, error: "插件已卸载" };
    const result = normalizePluginPackage(input);
    if (!result.ok) return result;
    const pkg = result.value;
    if (pkg.manifest.id !== id) return { ok: false, error: "更新包的插件 ID 必须保持一致" };
    let staged;
    try {
      staged = await this.#files.stage(pkg);
    } catch (error) {
      return { ok: false, error: toUserMessage(error, { fallback: "新版源码保存失败" }) };
    }
    const diff = permissionDiff(existing.manifest, pkg.manifest);
    const needsReview = diff.permissions.length > 0 || diff.hosts.length > 0;
    const next = {
      ...existing,
      manifest: pkg.manifest,
      updatedAt: Date.now(),
      enabled: needsReview ? false : existing.enabled,
      contentHash: staged.contentHash,
      previousContentHash: staged.contentHash === existing.contentHash
        ? existing.previousContentHash : existing.contentHash,
      grants: {
        permissions: [...pkg.manifest.permissions],
        hosts: [...pkg.manifest.hosts]
      }
    };
    try {
      await this.#store.commitChecked({
        [KEY.registry]: this.list.map((record) => record.id === id ? next : record)
      });
    } catch (error) {
      await this.#files.discard(id, staged.contentHash).catch(() => {});
      return { ok: false, error: toUserMessage(error, { fallback: "插件更新信息保存失败" }) };
    }
    this.emit("change", { external: false });
    return { ok: true, record: this.find(id), needsReview };
  }

  async rollback(id) {
    const existing = this.find(id);
    if (!existing?.previousContentHash) return { ok: false, error: "没有可回滚的旧版本" };
    try {
      const previous = await this.#files.load(id, existing.previousContentHash);
      const next = {
        ...existing,
        manifest: previous.manifest,
        contentHash: existing.previousContentHash,
        previousContentHash: existing.contentHash,
        updatedAt: Date.now(),
        enabled: false,
        grants: {
          permissions: existing.grants.permissions.filter((entry) => previous.manifest.permissions.includes(entry)),
          hosts: existing.grants.hosts.filter((entry) => previous.manifest.hosts.includes(entry))
        }
      };
      await this.#store.commitChecked({
        [KEY.registry]: this.list.map((record) => record.id === id ? next : record)
      });
      this.emit("change", { external: false });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: toUserMessage(error, { fallback: "旧版本读取或回滚失败" }) };
    }
  }

  async setEnabled(id, enabled) {
    const existing = this.find(id);
    if (!existing) return { ok: false, error: "插件已卸载" };
    if (enabled) {
      const granted = existing.manifest.permissions.every((entry) => existing.grants.permissions.includes(entry))
        && existing.manifest.hosts.every((entry) => existing.grants.hosts.includes(entry));
      if (!granted) return { ok: false, error: "请先确认插件声明的权限和网络来源" };
    }
    if (existing.enabled === enabled) return { ok: true };
    await this.#store.set(KEY.registry, this.list.map((record) => (
      record.id === id ? { ...record, enabled } : record
    )));
    this.emit("change", { external: false });
    return { ok: true };
  }

  async setGlobalEnabled(enabled) {
    await this.#store.set(KEY.prefs, { enabled: Boolean(enabled) });
    this.emit("change", { external: false });
  }

  async uninstall(id, { deleteData = false } = {}) {
    if (!this.find(id)) return { ok: false, error: "插件已卸载" };
    const patch = { [KEY.registry]: this.list.filter((record) => record.id !== id) };
    if (deleteData) {
      const settings = { ...this.#store.get(KEY.settings) };
      const data = { ...this.#store.get(KEY.data) };
      delete settings[id];
      delete data[id];
      patch[KEY.settings] = settings;
      patch[KEY.data] = data;
    }
    try {
      await this.#store.commitChecked(patch);
    } catch (error) {
      return { ok: false, error: toUserMessage(error, { fallback: "卸载信息保存失败，请重试" }) };
    }
    this.#settingsMirror = clone(this.#store.get(KEY.settings));
    this.#dataMirror = clone(this.#store.get(KEY.data));
    this.emit("change", { external: false });
    this.#files.remove(id).catch((error) => console.warn("[plugins] 源码清理失败，将在下次启动重试:", error));
    return { ok: true };
  }

  settingsFor(id) {
    const record = this.find(id);
    if (!record) return {};
    const stored = this.#store.get(KEY.settings)[id];
    return normalizePluginSettings(record.manifest, {
      ...defaultPluginSettings(record.manifest),
      ...stored
    });
  }

  async updateSettings(id, values) {
    const record = this.find(id);
    if (!record) return { ok: false, error: "插件已卸载" };
    const next = {
      ...this.#store.get(KEY.settings),
      [id]: normalizePluginSettings(record.manifest, values)
    };
    await this.#store.set(KEY.settings, next);
    this.#settingsMirror = clone(next);
    this.emit("settings", { id, settings: this.settingsFor(id), external: false });
    return { ok: true };
  }

  getData(id, key, fallback) {
    if (!this.find(id)) throw new UserError("插件已卸载");
    if (!isValidDataKey(key)) throw new UserError("数据键名无效");
    const values = this.#store.get(KEY.data)[id] || {};
    return clone(Object.hasOwn(values, key) ? values[key] : fallback);
  }

  setData(id, key, value) {
    if (!isSafeJsonValue(value)) return Promise.reject(new UserError("数据必须是安全的 JSON 值"));
    const cloned = clone(value);
    return this.#mutateData(id, (values) => {
      if (!isValidDataKey(key)) throw new UserError("数据键名无效");
      values[key] = cloned;
    }, { key, value: cloned, external: false });
  }

  removeData(id, key) {
    return this.#mutateData(id, (values) => {
      if (!isValidDataKey(key)) throw new UserError("数据键名无效");
      delete values[key];
    }, { key, value: null, removed: true, external: false });
  }

  clearData(id) {
    return this.#mutateData(id, (values) => {
      for (const key of Object.keys(values)) delete values[key];
    }, { clear: true, external: false });
  }

  async packageFor(id) {
    const record = this.find(id);
    if (!record) throw new UserError("插件已卸载");
    return this.#files.load(id, record.contentHash);
  }

  #mutateData(id, mutate, event) {
    const previous = this.#dataQueues.get(id) || Promise.resolve();
    const run = previous.catch(() => {}).then(async () => {
      if (!this.find(id)) throw new UserError("插件已卸载");
      const all = clone(this.#store.get(KEY.data));
      const values = { ...all[id] };
      mutate(values);
      all[id] = values;
      if (jsonByteLength(values) > PLUGIN_LIMITS.dataBytesPerPlugin) {
        throw new UserError("该插件的本地数据已超过 64 KiB");
      }
      if (jsonByteLength(all) > PLUGIN_LIMITS.dataBytesTotal) {
        throw new UserError("全部插件的本地数据已超过 2 MiB");
      }
      await this.#store.commitChecked({ [KEY.data]: all });
      this.#dataMirror = clone(this.#store.get(KEY.data));
      this.emit("data", { id, ...event });
    });
    this.#dataQueues.set(id, run);
    const cleanup = () => {
      if (this.#dataQueues.get(id) === run) this.#dataQueues.delete(id);
    };
    run.then(cleanup, cleanup);
    return run;
  }

  #syncSettings(next) {
    const previous = this.#settingsMirror;
    this.#settingsMirror = clone(next);
    const ids = new Set([...Object.keys(previous), ...Object.keys(next)]);
    for (const id of ids) {
      if (JSON.stringify(previous[id]) === JSON.stringify(next[id])) continue;
      this.emit("settings", { id, settings: this.settingsFor(id), external: true });
    }
  }

  #syncData(next) {
    const previous = this.#dataMirror;
    this.#dataMirror = clone(next);
    const ids = new Set([...Object.keys(previous), ...Object.keys(next)]);
    for (const id of ids) {
      const before = previous[id] || {};
      const after = next[id] || {};
      const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
      for (const key of keys) {
        if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
        this.emit("data", {
          id,
          key,
          value: Object.hasOwn(after, key) ? after[key] : null,
          removed: !Object.hasOwn(after, key),
          external: true
        });
      }
    }
  }
}
