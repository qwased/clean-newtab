import { toUserMessage } from "../../../lib/errors.js";
import { withTimeout, openInNewTab } from "../../../lib/net.js";
import { isValidHttpUrl } from "../../../lib/url.js";
import { isHostAllowed, isPlainObject, isSafeJsonValue, isValidDataKey, jsonByteLength, PLUGIN_LIMITS } from "../plugin-model.js";

const MAX_NETWORK_RESPONSE = 1024 * 1024;
const MAX_NETWORK_BODY = 32 * 1024;
const SAFE_RESPONSE_HEADERS = ["content-type", "cache-control", "etag", "last-modified"];
const FORBIDDEN_REQUEST_HEADERS = new Set(["cookie", "host", "origin", "referer", "content-length"]);

export class PluginApiError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "PluginApiError";
    this.code = code;
  }
}

/** 每个实例独立的权限与限频边界。 */
export class ApiBroker {
  #service;
  #record;
  #isActive;
  #notify;
  #preview;
  #previewData = {};
  #calls = new Map();
  #abort = new AbortController();

  constructor({ service, record, isActive, notify, preview = false }) {
    this.#service = service;
    this.#record = record;
    this.#isActive = isActive;
    this.#notify = notify;
    this.#preview = preview;
  }

  async handle(payload) {
    this.#assertActive();
    if (!isPlainObject(payload) || typeof payload.method !== "string" || !isPlainObject(payload.params)) {
      throw new PluginApiError("INVALID_REQUEST", "插件请求格式无效");
    }
    this.#limit("all", 120, 10000);
    const { method, params } = payload;
    let value;
    switch (method) {
      case "storage.get": value = await this.#storageGet(params); break;
      case "storage.set": value = await this.#storageSet(params); break;
      case "storage.remove": value = await this.#storageRemove(params); break;
      case "storage.clear": value = await this.#storageClear(params); break;
      case "ui.notify": value = this.#notifyPlugin(params); break;
      case "navigation.open": value = this.#open(params); break;
      case "network.fetch": value = await this.#fetch(params); break;
      default: throw new PluginApiError("METHOD_NOT_FOUND", "插件请求的能力不存在");
    }
    this.#assertActive();
    return value;
  }

  dispose() {
    this.#abort.abort();
    this.#calls.clear();
  }

  #assertActive() {
    if (this.#abort.signal.aborted || !this.#isActive()) throw new PluginApiError("INSTANCE_STOPPED", "插件实例已停止");
  }

  #permission(name) {
    if (!this.#record.manifest.permissions.includes(name)
      || !this.#record.grants.permissions.includes(name)) {
      throw new PluginApiError("PERMISSION_DENIED", `插件未获得 ${name} 权限`);
    }
  }

  #limit(key, count, interval) {
    const now = Date.now();
    const recent = (this.#calls.get(key) || []).filter((time) => now - time < interval);
    if (recent.length >= count) throw new PluginApiError("RATE_LIMITED", "插件操作过于频繁，请稍后重试");
    recent.push(now);
    this.#calls.set(key, recent);
  }

  #storageGet({ key, fallback }) {
    this.#permission("storage");
    if (!isValidDataKey(key) || !isSafeJsonValue(fallback)) {
      throw new PluginApiError("INVALID_REQUEST", "存储键或默认值无效");
    }
    if (this.#preview) {
      const value = Object.hasOwn(this.#previewData, key) ? this.#previewData[key] : fallback;
      return structuredClone(value);
    }
    return this.#service.getData(this.#record.id, key, fallback);
  }

  async #storageSet({ key, value }) {
    this.#permission("storage");
    this.#limit("storage", 60, 10000);
    if (!isValidDataKey(key) || !isSafeJsonValue(value)) {
      throw new PluginApiError("INVALID_REQUEST", "存储键或数据值无效");
    }
    if (this.#preview) {
      const next = { ...this.#previewData, [key]: structuredClone(value) };
      if (jsonByteLength(next) > PLUGIN_LIMITS.dataBytesPerPlugin) {
        throw new PluginApiError("PACKAGE_TOO_LARGE", "预览数据超过 64 KiB");
      }
      this.#previewData = next;
      return null;
    }
    await this.#service.setData(this.#record.id, key, value);
    return null;
  }

  async #storageRemove({ key }) {
    this.#permission("storage");
    if (!isValidDataKey(key)) throw new PluginApiError("INVALID_REQUEST", "存储键无效");
    if (this.#preview) {
      delete this.#previewData[key];
      return null;
    }
    await this.#service.removeData(this.#record.id, key);
    return null;
  }

  async #storageClear() {
    this.#permission("storage");
    if (this.#preview) {
      this.#previewData = {};
      return null;
    }
    await this.#service.clearData(this.#record.id);
    return null;
  }

  #notifyPlugin({ message }) {
    if (typeof message !== "string") throw new PluginApiError("INVALID_REQUEST", "提示内容必须是文本");
    this.#limit("notify", 5, 10000);
    this.#notify(message.trim().slice(0, 200));
    return null;
  }

  #open({ url }) {
    this.#permission("navigation");
    if (!isValidHttpUrl(url)) throw new PluginApiError("INVALID_REQUEST", "只能打开有效的 HTTP(S) 地址");
    this.#limit("navigation", 3, 10000);
    openInNewTab(url);
    return null;
  }

  async #fetch({ url, options = {} }) {
    const grantedHosts = this.#record.grants.hosts.filter((host) => this.#record.manifest.hosts.includes(host));
    if (!grantedHosts.length || !isHostAllowed(url, grantedHosts)) {
      throw new PluginApiError("HOST_DENIED", "请求来源未获插件授权");
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new PluginApiError("INVALID_REQUEST", "网络地址无效");
    }
    if (parsedUrl.username || parsedUrl.password) {
      throw new PluginApiError("INVALID_REQUEST", "网络地址不能内嵌凭据");
    }
    if (!isPlainObject(options)) throw new PluginApiError("INVALID_REQUEST", "网络选项无效");
    const method = options.method || "GET";
    if (!["GET", "POST"].includes(method)) throw new PluginApiError("INVALID_REQUEST", "仅支持 GET 或 POST");
    const body = options.body;
    if (body !== undefined && (typeof body !== "string" || byteLength(body) > MAX_NETWORK_BODY || method === "GET")) {
      throw new PluginApiError("INVALID_REQUEST", "请求体无效或超过 32 KiB");
    }
    const responseType = options.responseType || "text";
    if (!["text", "json"].includes(responseType)) throw new PluginApiError("INVALID_REQUEST", "响应类型无效");
    const headers = this.#requestHeaders(options.headers);
    this.#limit("network", 20, 60000);
    try {
      return await withTimeout(10000, async (signal) => {
        const response = await fetch(url, {
          method,
          headers,
          body,
          signal,
          credentials: "omit",
          referrerPolicy: "no-referrer",
          redirect: "error"
        });
        if (!isHostAllowed(response.url || url, grantedHosts)) {
          throw new PluginApiError("HOST_DENIED", "响应来源未获授权");
        }
        const text = await this.#readBody(response);
        let result = text;
        if (responseType === "json") {
          try {
            result = JSON.parse(text);
          } catch {
            throw new PluginApiError("INVALID_RESPONSE", "网络响应不是有效 JSON");
          }
          if (!isSafeJsonValue(result)) throw new PluginApiError("INVALID_RESPONSE", "网络 JSON 数据结构不受支持");
        }
        return {
          status: response.status,
          ok: response.ok,
          headers: Object.fromEntries(SAFE_RESPONSE_HEADERS.map((name) => [name, response.headers.get(name) || ""])),
          body: result
        };
      }, this.#abort.signal);
    } catch (error) {
      if (error instanceof PluginApiError) throw error;
      throw new PluginApiError("NETWORK_FAILED", toUserMessage(error, {
        fallback: "网络请求失败",
        timeout: "网络请求超时"
      }));
    }
  }

  #requestHeaders(raw) {
    if (raw === undefined) return {};
    if (!isPlainObject(raw) || Object.keys(raw).length > 20) {
      throw new PluginApiError("INVALID_REQUEST", "请求头数量无效");
    }
    const headers = {};
    for (const [name, value] of Object.entries(raw)) {
      const lower = name.toLowerCase();
      if (!/^[a-z0-9-]+$/.test(lower) || FORBIDDEN_REQUEST_HEADERS.has(lower)
        || typeof value !== "string" || value.length > 4096) {
        throw new PluginApiError("INVALID_REQUEST", "请求头不受支持");
      }
      headers[lower] = value;
    }
    return headers;
  }

  async #readBody(response) {
    if (!response.body) return "";
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_NETWORK_RESPONSE) {
        await reader.cancel();
        throw new PluginApiError("INVALID_RESPONSE", "网络响应超过 1 MiB");
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
  }
}

function byteLength(value) {
  return new TextEncoder().encode(value).byteLength;
}
