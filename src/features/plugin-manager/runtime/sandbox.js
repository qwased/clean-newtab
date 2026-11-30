import { createPluginMessage, normalizePluginMessage } from "./message-protocol.js";

const fragment = new URLSearchParams(window.location.hash.slice(1));
const pluginId = fragment.get("pluginId") || "";
const instanceId = fragment.get("instanceId") || "";
const sessionToken = fragment.get("sessionToken") || "";
const hasIdentity = [pluginId, instanceId, sessionToken].every((value) => value.length > 0 && value.length <= 160);

const root = document.getElementById("plugin-root");
const abortController = new AbortController();
const pending = new Map();
const disposeCallbacks = new Set();
const settingsListeners = new Set();
const environmentListeners = new Set();
const dataListeners = new Set();

let settings = Object.freeze({});
let environment = Object.freeze({});
let pluginDefinition = null;
let pluginContext = null;
let requestCounter = 0;
let resizeObserver = null;
let lastHeight = -1;
let initialized = false;
let running = false;
let stopping = false;
let stopped = false;
let stopPromise = null;
let hostOrigin = "*";

/** 所有消息只发往父窗口；握手后再使用宿主提供的精确 origin。 */
function send(type, payload = null, requestId = "") {
  const message = createPluginMessage({
    type,
    pluginId,
    instanceId,
    sessionToken,
    requestId,
    payload
  });
  window.parent.postMessage(message, hostOrigin);
}

function createError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function stoppedError() {
  return createError("INSTANCE_STOPPED", "插件实例已停止");
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function errorMessage(error) {
  let message = "";
  try {
    message = typeof error?.message === "string" ? error.message : String(error);
  } catch {
    // 插件抛出的值可能带有异常 toString，仍要保证错误上报可继续。
  }
  return (message || "插件激活失败").slice(0, 2000);
}

function reportError(error) {
  if (stopping || stopped) return;
  running = false;
  send("error", { code: "ACTIVATION_FAILED", message: errorMessage(error) });
}

/** 每个请求只跟踪一个响应；停止时统一拒绝，不留下悬挂 Promise。 */
function request(method, params) {
  if (stopping || stopped) return Promise.reject(stoppedError());
  const requestId = `request-${++requestCounter}`;
  return new Promise((resolve, reject) => {
    pending.set(requestId, { resolve, reject });
    try {
      send("request", { method, params }, requestId);
    } catch (error) {
      pending.delete(requestId);
      reject(error);
    }
  });
}

function handleResponse(message) {
  const request = pending.get(message.requestId);
  if (!request) return;
  pending.delete(message.requestId);

  const payload = message.payload;
  if (isRecord(payload) && payload.ok === true) {
    request.resolve(payload.value);
    return;
  }
  if (isRecord(payload) && payload.ok === false && isRecord(payload.error)
    && typeof payload.error.code === "string" && typeof payload.error.message === "string") {
    request.reject(createError(payload.error.code, payload.error.message));
    return;
  }
  request.reject(new Error("宿主返回了无效的插件响应"));
}

function rejectPending() {
  const requests = [...pending.values()];
  pending.clear();
  for (const request of requests) request.reject(stoppedError());
}

function subscribe(collection, callback) {
  if (typeof callback !== "function") throw new TypeError("插件订阅回调必须是函数");
  if (stopped) return () => {};
  collection.add(callback);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    collection.delete(callback);
  };
}

function notifyListeners(listeners, value) {
  for (const callback of [...listeners]) {
    if (!listeners.has(callback)) continue;
    try {
      callback(value);
    } catch (error) {
      // 单个订阅者失败不能阻止其他订阅者，也不能越过沙箱边界抛出。
      reportError(error);
    }
  }
}

function applyEnvironment(value) {
  const documentRoot = document.documentElement;
  if (["auto", "light", "dark"].includes(value.theme)) documentRoot.dataset.theme = value.theme;
  else delete documentRoot.dataset.theme;

  if (Number.isFinite(value.opacity)) {
    const glass = Math.max(0.2, Math.min(0.8, value.opacity / 100));
    documentRoot.style.setProperty("--glass", String(glass));
  } else documentRoot.style.removeProperty("--glass");
  documentRoot.toggleAttribute("data-wallpaper", value.hasWallpaper === true);
}

function updateSettings(value) {
  if (!isRecord(value)) return;
  settings = Object.freeze({ ...value });
  if (pluginContext) pluginContext.settings = settings;
  notifyListeners(settingsListeners, settings);
}

function updateEnvironment(value) {
  if (!isRecord(value)) return;
  environment = Object.freeze({ ...value });
  applyEnvironment(environment);
  if (pluginContext) pluginContext.environment = environment;
  notifyListeners(environmentListeners, environment);
}

function handleParentEvent(payload) {
  if (!isRecord(payload)) return;
  if (payload.kind === "settings") {
    updateSettings(payload.value);
    return;
  }
  if (payload.kind === "environment") {
    updateEnvironment(payload.value);
    return;
  }
  if (payload.kind !== "data") return;
  if (payload.clear !== true && typeof payload.key !== "string") return;

  // 删除与清空也走同一订阅；扩展标记便于调用方区分这两种变化。
  const change = {
    key: typeof payload.key === "string" ? payload.key : "",
    value: payload.removed === true || payload.clear === true ? null : payload.value,
    external: payload.external === true
  };
  if (payload.removed === true) change.removed = true;
  if (payload.clear === true) change.clear = true;
  notifyListeners(dataListeners, Object.freeze(change));
}

function createContext(payload) {
  const capabilities = payload.capabilities;
  const context = {
    root,
    signal: abortController.signal,
    manifest: payload.pkg.manifest,
    settings,
    environment,
    host: {
      notify: (message) => request("ui.notify", { message }),
      openUrl: (url) => {
        if (capabilities.navigation !== true) {
          return Promise.reject(createError("PERMISSION_DENIED", "未授予打开网址权限"));
        }
        return request("navigation.open", { url });
      }
    },
    onDispose: (callback) => subscribe(disposeCallbacks, callback),
    onSettingsChange: (callback) => subscribe(settingsListeners, callback),
    onEnvironmentChange: (callback) => subscribe(environmentListeners, callback)
  };

  if (capabilities.storage === true) {
    context.storage = {
      get: (key, fallback = null) => request("storage.get", { key, fallback }),
      set: (key, value) => request("storage.set", { key, value }),
      remove: (key) => request("storage.remove", { key }),
      clear: () => request("storage.clear", {}),
      onChange: (callback) => subscribe(dataListeners, callback)
    };
  }

  if (Array.isArray(capabilities.hosts) && capabilities.hosts.length > 0) {
    context.net = {
      fetch: (url, options = {}) => request("network.fetch", { url, options })
    };
  }
  return context;
}

function publishSize() {
  if (!running || stopping || stopped) return;
  const height = Math.ceil(root.getBoundingClientRect().height);
  if (!Number.isFinite(height) || height === lastHeight) return;
  lastHeight = height;
  send("resize", { height });
}

function observeSize() {
  if (typeof ResizeObserver !== "function") {
    publishSize();
    return;
  }
  resizeObserver = new ResizeObserver(publishSize);
  resizeObserver.observe(root);
}

/** 编译只发生在固定沙箱页；插件入口是经典脚本而非 ES Module。 */
async function activate(payload) {
  try {
    if (!isRecord(payload) || !isRecord(payload.pkg) || !isRecord(payload.pkg.files)
      || typeof payload.pkg.files["plugin.js"] !== "string" || !isRecord(payload.capabilities)) {
      throw new Error("插件初始化载荷无效");
    }

    updateSettings(payload.settings);
    updateEnvironment(payload.environment);

    const style = document.createElement("style");
    style.textContent = payload.pkg.files["style.css"] || "";
    document.head.append(style);

    pluginContext = createContext(payload);
    let definition;
    let defined = false;
    const definePlugin = (value) => {
      if (defined) throw new Error("definePlugin 只能调用一次");
      defined = true;
      definition = value;
    };

    const source = payload.pkg.files["plugin.js"];
    const compile = new Function("definePlugin", source);
    compile(definePlugin);
    if (!defined || !definition || typeof definition.activate !== "function") {
      throw new Error("插件必须调用一次 definePlugin 并提供 activate(context)");
    }

    pluginDefinition = definition;
    await definition.activate(pluginContext);
    if (stopping || stopped || abortController.signal.aborted) return;

    document.documentElement.dataset.ready = "";
    running = true;
    send("running");
    observeSize();
  } catch (error) {
    reportError(error);
  }
}

/** 停止幂等；任何清理异常都不能阻止其余回调与 stopped 通知。 */
function stop() {
  if (stopPromise) return stopPromise;
  stopping = true;
  running = false;
  abortController.abort();
  rejectPending();
  window.removeEventListener("message", handleMessage);
  if (resizeObserver) resizeObserver.disconnect();
  resizeObserver = null;
  delete document.documentElement.dataset.ready;

  stopPromise = (async () => {
    if (pluginDefinition && typeof pluginDefinition.deactivate === "function") {
      try {
        await pluginDefinition.deactivate();
      } catch {
        // 停用失败由宿主结束实例，继续执行其余清理。
      }
    }

    // 清理回调可能登记下一个清理回调，因此直到集合排空为止。
    while (disposeCallbacks.size > 0) {
      const callbacks = [...disposeCallbacks];
      disposeCallbacks.clear();
      for (const callback of callbacks) {
        try {
          await callback();
        } catch {
          // 一个插件清理回调不能阻断同实例的其他清理回调。
        }
      }
    }

    settingsListeners.clear();
    environmentListeners.clear();
    dataListeners.clear();
    rejectPending();
    stopped = true;
    send("stopped");
  })();
  return stopPromise;
}

function handleMessage(event) {
  if (event.source !== window.parent) return;
  const message = normalizePluginMessage(event.data, "parent");
  if (!message || message.pluginId !== pluginId || message.instanceId !== instanceId
    || message.sessionToken !== sessionToken) return;

  if (message.type === "stop") {
    void stop();
    return;
  }
  if (stopping || stopped) return;

  if (message.type === "init") {
    if (initialized) return;
    initialized = true;
    if (event.origin && event.origin !== "null") hostOrigin = event.origin;
    void activate(message.payload);
    return;
  }
  if (!initialized) return;
  if (message.type === "response") handleResponse(message);
  else if (message.type === "event") handleParentEvent(message.payload);
}

// 先监听再握手，避免宿主在 ready 后立即发送 init 时发生竞态。
window.addEventListener("message", handleMessage);
if (hasIdentity) send("ready");
