import { Emitter } from "../../../core/emitter.js";
import { toUserMessage } from "../../../lib/errors.js";
import { defaultPluginSettings, normalizePluginPackage } from "../plugin-model.js";
import { PluginInstance } from "./plugin-instance.js";
import { SlotRegistry } from "./slot-registry.js";

function pluginErrorMessage(error, fallback) {
  if (error?.code && typeof error.message === "string") return error.message.slice(0, 500);
  return toUserMessage(error, { fallback });
}

/** 当前页面的插件实例协调器。持久目标状态来自 PluginService，运行状态不写入存储。 */
export class PluginHost extends Emitter {
  #service;
  #slots;
  #environment;
  #notify;
  #instances = new Map();
  #errors = new Map();
  #queues = new Map();
  #previews = new Set();
  #started = false;
  #disposed = false;
  #idleHandle = null;
  #off = [];

  constructor({ service, slotRoot, environment, onEnvironmentChange, notify }) {
    super();
    this.#service = service;
    this.#slots = new SlotRegistry(slotRoot, {
      onChange: (widgets) => this.emit("widgetschange", widgets)
    });
    this.#environment = environment;
    this.#notify = notify;
    this.#off.push(
      service.on("change", () => this.#scheduleAll()),
      service.on("settings", ({ id, settings }) => this.#instances.get(id)?.sendSettings(settings)),
      service.on("data", ({ id, ...change }) => this.#instances.get(id)?.sendData(change)),
      onEnvironmentChange((value) => {
        for (const instance of this.#instances.values()) instance.sendEnvironment(value);
      })
    );
  }

  init() {
    if (this.#started || this.#disposed) return;
    const start = () => {
      if (this.#disposed) return;
      this.#started = true;
      this.#scheduleAll();
    };
    if (typeof requestIdleCallback === "function") {
      this.#idleHandle = requestIdleCallback(start, { timeout: 800 });
    } else {
      this.#idleHandle = setTimeout(start, 80);
    }
  }

  /** 获取当前已挂载的插件外层卡片列表 */
  getWidgetElements() {
    return this.#slots.getWidgetElements();
  }

  /** 同步插件槽位容器状态（全部插件为 free 时设置 data-all-free） */
  syncContainerState() {
    this.#slots.syncContainerState();
  }

  /** 订阅已挂载插件卡片的挂载/卸载变化，返回取消函数 */
  onWidgetsChange(listener) {
    return this.on("widgetschange", listener);
  }

  statusFor(id) {
    const instance = this.#instances.get(id);
    if (instance) return { status: instance.status, error: instance.error };
    if (!this.#service.find(id)) return { status: "uninstalled", error: "" };
    if (!this.#service.globalEnabled) return { status: "paused", error: "" };
    if (this.#errors.has(id)) return { status: "error", error: this.#errors.get(id) };
    return { status: "disabled", error: "" };
  }

  async preview(input, mount) {
    const result = normalizePluginPackage(input);
    if (!result.ok) return result;
    const pkg = result.value;
    const record = {
      id: pkg.manifest.id,
      manifest: pkg.manifest,
      contentHash: "0".repeat(64),
      enabled: true,
      grants: {
        permissions: [...pkg.manifest.permissions],
        hosts: [...pkg.manifest.hosts]
      }
    };
    const instance = new PluginInstance({
      record,
      pkg,
      settings: defaultPluginSettings(pkg.manifest),
      mount,
      service: this.#service,
      environment: this.#environment,
      notify: this.#notify,
      preview: true,
      onStatus: (status) => {
        if (status.status === "error") this.#previews.delete(instance);
        this.emit("previewstatus", status);
      }
    });
    this.#previews.add(instance);
    try {
      await instance.start();
      return { ok: true, instance };
    } catch (error) {
      this.#previews.delete(instance);
      await instance.stop();
      return { ok: false, error: pluginErrorMessage(error, "插件预览失败") };
    }
  }

  async stopPreview(instance) {
    if (!instance) return;
    this.#previews.delete(instance);
    await instance.stop();
  }

  #scheduleAll() {
    if (!this.#started || this.#disposed) return;
    const records = this.#service.list;
    this.#slots.syncOrder(records);
    const ids = new Set([...records.map((record) => record.id), ...this.#instances.keys()]);
    for (const id of ids) this.#schedule(id);
  }

  #schedule(id) {
    const instance = this.#instances.get(id);
    const record = this.#service.find(id);
    const shouldRun = Boolean(record?.enabled && this.#service.globalEnabled);
    // 不等启动队列就先撤销旧实例，停用能快速中止网络与 RPC。
    if (instance && (!shouldRun || instance.contentHash !== record.contentHash)) void instance.stop();
    const previous = this.#queues.get(id) || Promise.resolve();
    const run = previous.catch(() => {}).then(() => this.#reconcile(id));
    this.#queues.set(id, run);
    const cleanup = () => {
      if (this.#queues.get(id) === run) this.#queues.delete(id);
    };
    run.then(cleanup, cleanup);
  }

  async #reconcile(id) {
    if (this.#disposed) return;
    const record = this.#service.find(id);
    const shouldRun = Boolean(record?.enabled && this.#service.globalEnabled);
    let instance = this.#instances.get(id);
    if (!shouldRun) {
      if (instance) await instance.stop();
      this.#instances.delete(id);
      this.#slots.remove(id);
      this.#errors.delete(id);
      this.emit("status", { id, status: record ? "disabled" : "uninstalled", error: "" });
      return;
    }
    if (instance && instance.contentHash === record.contentHash
      && ["starting", "running"].includes(instance.status)) return;
    if (instance) {
      await instance.stop();
      if (this.#instances.get(id) === instance) this.#instances.delete(id);
      instance = null;
    }
    let pkg;
    try {
      pkg = await this.#service.packageFor(id);
    } catch (error) {
      this.#errors.set(id, toUserMessage(error, { fallback: "插件源码读取或校验失败" }));
      this.#slots.remove(id);
      this.emit("status", { id, status: "error", error: this.#errors.get(id) });
      return;
    }
    // OPFS 读取期间目标可能已改变；旧任务不得复活插件。
    const latest = this.#service.find(id);
    if (this.#disposed || !latest?.enabled || !this.#service.globalEnabled || latest.contentHash !== record.contentHash) return;
    const mount = this.#slots.mount(latest);
    this.#slots.syncOrder(this.#service.list);
    const next = new PluginInstance({
      record: latest,
      pkg,
      settings: this.#service.settingsFor(id),
      mount,
      service: this.#service,
      environment: this.#environment,
      notify: this.#notify,
      onStatus: ({ status, error }) => {
        if (status === "error") {
          if (error) this.#errors.set(id, error);
          if (this.#instances.get(id) === next) {
            this.#instances.delete(id);
            this.#slots.remove(id);
          }
        } else if (error) {
          this.#errors.set(id, error);
        }
        this.emit("status", { id, status, error });
      }
    });
    this.#instances.set(id, next);
    this.#errors.delete(id);
    this.emit("status", { id, status: "starting", error: "" });
    try {
      await next.start();
    } catch (error) {
      const message = pluginErrorMessage(error, "插件启动失败");
      this.#errors.set(id, message);
      if (this.#instances.get(id) === next) this.#instances.delete(id);
      await next.stop();
      this.#slots.remove(id);
      this.emit("status", { id, status: "error", error: message });
    }
  }

  async dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    if (typeof cancelIdleCallback === "function" && this.#idleHandle !== null) cancelIdleCallback(this.#idleHandle);
    clearTimeout(this.#idleHandle);
    for (const off of this.#off) off();
    const instances = [...this.#instances.values(), ...this.#previews];
    await Promise.all(instances.map((instance) => instance.stop()));
    this.#instances.clear();
    this.#previews.clear();
    this.#slots.clear();
  }
}
