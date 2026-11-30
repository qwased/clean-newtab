import { ApiBroker, PluginApiError } from "./api-broker.js";
import { createPluginMessage, normalizePluginMessage } from "./message-protocol.js";

const START_TIMEOUT = 5000;
const STOP_GRACE = 250;

/** 一个插件的一代运行实例。实例销毁后，旧令牌和请求永久失效。 */
export class PluginInstance {
  #record;
  #pkg;
  #settings;
  #mount;
  #service;
  #environment;
  #notify;
  #preview;
  #onStatus;
  #iframe = null;
  #broker = null;
  #status = "idle";
  #error = "";
  #destroyed = false;
  #stopping = false;
  #initialized = false;
  #instanceId = crypto.randomUUID();
  #sessionToken = crypto.randomUUID();
  #startTimer = null;
  #startSettlers = null;
  #stopResolve;
  #stopped = new Promise((resolve) => { this.#stopResolve = resolve; });
  #onMessage = (event) => this.#receive(event);

  constructor({ record, pkg, settings, mount, service, environment, notify, preview = false, onStatus }) {
    this.#record = record;
    this.#pkg = pkg;
    this.#settings = settings;
    this.#mount = mount;
    this.#service = service;
    this.#environment = environment;
    this.#notify = notify;
    this.#preview = preview;
    this.#onStatus = onStatus;
  }

  get id() { return this.#record.id; }
  get contentHash() { return this.#record.contentHash; }
  get status() { return this.#status; }
  get error() { return this.#error; }

  isActive() {
    return !this.#destroyed && !this.#stopping && ["starting", "running"].includes(this.#status);
  }

  async start() {
    if (this.#status === "running") return;
    if (this.#status !== "idle") throw new Error("插件实例已经启动或停止");
    this.#setStatus("starting");
    this.#broker = new ApiBroker({
      service: this.#service,
      record: this.#record,
      preview: this.#preview,
      isActive: () => this.isActive(),
      notify: this.#notify
    });
    const params = new URLSearchParams({
      pluginId: this.id,
      instanceId: this.#instanceId,
      sessionToken: this.#sessionToken
    });
    const base = typeof chrome !== "undefined" && chrome.runtime?.getURL
      ? chrome.runtime.getURL("src/features/plugin-manager/runtime/sandbox.html")
      : new URL("./sandbox.html", import.meta.url).href;
    const iframe = document.createElement("iframe");
    iframe.className = "plugin-widget__frame";
    iframe.src = `${base}#${params}`;
    iframe.title = `${this.#record.manifest.name}插件`;
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.style.height = this.#record.manifest.contributes.widget.size === "half" ? "128px" : "176px";
    this.#iframe = iframe;
    window.addEventListener("message", this.#onMessage);
    this.#mount.replaceChildren(iframe);
    const promise = new Promise((resolve, reject) => {
      this.#startSettlers = { resolve, reject };
    });
    this.#startTimer = setTimeout(() => {
      this.#fail(new PluginApiError("ACTIVATION_FAILED", "插件启动超时"));
    }, START_TIMEOUT);
    return promise;
  }

  /** 请求停止；可重复调用，旧实例不会再处理任何能力请求。 */
  async stop() {
    if (this.#destroyed) return;
    if (this.#stopping) return this.#stopped;
    this.#stopping = true;
    this.#setStatus("stopping");
    this.#broker?.dispose();
    if (this.#startSettlers) {
      const error = new PluginApiError("INSTANCE_STOPPED", "插件实例已停止");
      this.#startSettlers.reject(error);
      this.#startSettlers = null;
    }
    clearTimeout(this.#startTimer);
    if (this.#iframe?.contentWindow) this.#post("stop", null, true);
    if (!this.#iframe) this.#destroy();
    await Promise.race([this.#stopped, new Promise((resolve) => setTimeout(resolve, STOP_GRACE))]);
    this.#destroy();
  }

  sendEnvironment(value) {
    if (this.#status === "running") this.#post("event", { kind: "environment", value });
  }

  sendSettings(value) {
    if (this.#status === "running") this.#post("event", { kind: "settings", value });
  }

  sendData(change) {
    if (this.#status === "running") this.#post("event", { kind: "data", ...change });
  }

  #receive(event) {
    if (this.#destroyed || event.source !== this.#iframe?.contentWindow) return;
    const message = normalizePluginMessage(event.data, "child");
    if (!message || message.pluginId !== this.id || message.instanceId !== this.#instanceId
      || message.sessionToken !== this.#sessionToken) return;
    if (this.#stopping) {
      if (message.type === "stopped") this.#stopResolve();
      return;
    }
    switch (message.type) {
      case "ready":
        if (!this.#initialized) {
          this.#initialized = true;
          this.#post("init", {
            pkg: this.#pkg,
            settings: this.#settings,
            environment: this.#environment(),
            capabilities: {
              storage: this.#record.grants.permissions.includes("storage"),
              navigation: this.#record.grants.permissions.includes("navigation"),
              hosts: [...this.#record.grants.hosts]
            }
          });
          // 源码已交给沙箱编译，宿主不再保留一份副本
          this.#pkg = null;
        }
        break;
      case "running":
        this.#setStatus("running");
        if (this.#startSettlers) {
          this.#startSettlers.resolve();
          this.#startSettlers = null;
        }
        clearTimeout(this.#startTimer);
        break;
      case "error":
        this.#fail(new PluginApiError(
          message.payload?.code || "ACTIVATION_FAILED",
          typeof message.payload?.message === "string" ? message.payload.message.slice(0, 500) : "插件运行失败"
        ));
        break;
      case "request":
        void this.#answer(message);
        break;
      case "resize":
        this.#resize(message.payload?.height);
        break;
      case "stopped":
        this.#stopResolve();
        break;
    }
  }

  async #answer(message) {
    let payload;
    try {
      const value = await this.#broker.handle(message.payload);
      payload = { ok: true, value: value === undefined ? null : value };
    } catch (error) {
      payload = {
        ok: false,
        error: {
          code: error.code || "HOST_ERROR",
          message: typeof error.message === "string" ? error.message.slice(0, 300) : "宿主能力调用失败"
        }
      };
    }
    if (!this.#destroyed && !this.#stopping) this.#post("response", payload, false, message.requestId);
  }

  #post(type, payload, force = false, requestId = "") {
    if (!this.#iframe?.contentWindow || (this.#destroyed && !force)) return;
    const message = createPluginMessage({
      type,
      pluginId: this.id,
      instanceId: this.#instanceId,
      sessionToken: this.#sessionToken,
      requestId,
      payload
    });
    // 沙箱为 opaque origin；目标窗口、source 校验和实例令牌共同限定路由。
    this.#iframe.contentWindow.postMessage(message, "*");
  }

  #resize(value) {
    if (!Number.isFinite(value) || !this.#iframe) return;
    const half = this.#record.manifest.contributes.widget.size === "half";
    const min = half ? 96 : 120;
    const max = half ? 320 : 480;
    const height = Math.max(min, Math.min(max, Math.round(value)));
    this.#iframe.style.height = `${height}px`;
  }

  #fail(error) {
    if (this.#destroyed || this.#stopping) return;
    this.#error = error.message;
    this.#broker?.dispose();
    this.#setStatus("error", error.message);
    if (this.#startSettlers) {
      this.#startSettlers.reject(error);
      this.#startSettlers = null;
    }
    if (this.#iframe?.contentWindow) this.#post("stop", null, true);
    this.#destroy();
  }

  #setStatus(status, error = "") {
    this.#status = status;
    if (error) this.#error = error;
    this.#onStatus?.({ id: this.id, status, error: this.#error });
  }

  #destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    clearTimeout(this.#startTimer);
    this.#startSettlers = null;
    this.#pkg = null;
    this.#broker?.dispose();
    window.removeEventListener("message", this.#onMessage);
    this.#iframe?.remove();
    this.#iframe = null;
    this.#mount.replaceChildren();
    this.#stopResolve();
  }
}
