export const PLUGIN_FORMAT = "clean-newtab-plugin";
export const PLUGIN_FORMAT_VERSION = 1;
export const PLUGIN_API_VERSION = 1;

export const PLUGIN_LIMITS = Object.freeze({
  packageBytes: 512 * 1024,
  sourceBytes: 256 * 1024,
  styleBytes: 64 * 1024,
  installed: 50,
  dataBytesPerPlugin: 64 * 1024,
  dataBytesTotal: 2 * 1024 * 1024,
  messageBytes: 64 * 1024,
  hostsPerPlugin: 10,
  settingsPerPlugin: 30
});

export const DEFAULT_PLUGIN_SOURCE = `definePlugin({
  async activate(context) {
    const title = document.createElement("h2");
    title.className = "plugin-title";
    title.textContent = context.manifest.name || "我的插件";

    const text = document.createElement("p");
    text.className = "hint";
    text.textContent = "插件已在独立沙箱中运行。";

    context.root.replaceChildren(title, text);
  }
});
`;

export const DEFAULT_PLUGIN_STYLE = `.plugin-title {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: 600;
}
`;

const ID_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/;
const DATA_KEY_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const SETTING_KEY_PATTERN = /^[a-z][a-z0-9-]*$/;
const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const PERMISSIONS = new Set(["storage", "navigation"]);
const SETTING_TYPES = new Set(["boolean", "string", "number", "select"]);

export function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function byteLength(value) {
  return new TextEncoder().encode(String(value)).byteLength;
}

export function jsonByteLength(value) {
  try {
    return byteLength(JSON.stringify(value));
  } catch {
    return Infinity;
  }
}

/** 只允许有界、无原型污染的 JSON 数据。 */
export function isSafeJsonValue(value, depth = 0) {
  if (value === null || typeof value === "boolean" || typeof value === "string") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (depth > 8 || !value || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.length <= 2000 && value.every((entry) => isSafeJsonValue(entry, depth + 1));
  }
  if (!isPlainObject(value)) return false;
  const entries = Object.entries(value);
  if (entries.length > 256) return false;
  return entries.every(([key, entry]) => (
    key.length <= 128 && !FORBIDDEN_KEYS.has(key) && isSafeJsonValue(entry, depth + 1)
  ));
}

function normalizeText(value, max, { trim = true } = {}) {
  if (typeof value !== "string") return null;
  const text = trim ? value.trim() : value;
  return text.length <= max ? text : null;
}

function normalizeHosts(raw) {
  if (raw === undefined) return { ok: true, value: [] };
  if (!Array.isArray(raw) || raw.length > PLUGIN_LIMITS.hostsPerPlugin) {
    return { ok: false, error: "网络来源数量无效" };
  }
  const hosts = [];
  for (const pattern of raw) {
    if (typeof pattern !== "string" || !/^https?:\/\/[^/]+\/\*$/.test(pattern)) {
      return { ok: false, error: "网络来源应使用 https://example.com/* 形式" };
    }
    let url;
    try {
      url = new URL(pattern.slice(0, -1));
    } catch {
      return { ok: false, error: "网络来源不是有效地址" };
    }
    if (url.username || url.password || url.hostname.includes("*")) {
      return { ok: false, error: "网络来源不能包含凭据或泛域名" };
    }
    const local = url.hostname === "localhost" || url.hostname.endsWith(".localhost")
      || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
    if (url.protocol === "http:" && !local) {
      return { ok: false, error: "HTTP 网络来源仅允许本机开发地址" };
    }
    const normalized = `${url.origin}/*`;
    if (!hosts.includes(normalized)) hosts.push(normalized);
  }
  return { ok: true, value: hosts };
}

function normalizeSetting(field) {
  if (!isPlainObject(field)) return null;
  const key = normalizeText(field.key, 64);
  const title = normalizeText(field.title, 40);
  const type = normalizeText(field.type, 20);
  if (!key || !SETTING_KEY_PATTERN.test(key) || FORBIDDEN_KEYS.has(key) || !title || !SETTING_TYPES.has(type)) return null;
  const result = { key, type, title, default: field.default };
  if (type === "boolean" && typeof field.default !== "boolean") return null;
  if (type === "string") {
    if (typeof field.default !== "string") return null;
    const maxLength = field.maxLength === undefined ? 200 : field.maxLength;
    if (!Number.isInteger(maxLength) || maxLength < 0 || maxLength > 4096 || field.default.length > maxLength) return null;
    result.maxLength = maxLength;
  }
  if (type === "number") {
    const { minimum = 0, maximum = 1000000, step = 1 } = field;
    if (![field.default, minimum, maximum, step].every(Number.isFinite) || minimum > maximum || step <= 0
      || field.default < minimum || field.default > maximum) return null;
    Object.assign(result, { minimum, maximum, step });
  }
  if (type === "select") {
    if (!Array.isArray(field.options) || field.options.length < 1 || field.options.length > 30) return null;
    const options = [];
    for (const option of field.options) {
      if (!isPlainObject(option)) return null;
      const value = normalizeText(option.value, 64);
      const label = normalizeText(option.label, 40);
      if (!value || !label || options.some((entry) => entry.value === value)) return null;
      options.push({ value, label });
    }
    if (!options.some((option) => option.value === field.default)) return null;
    result.options = options;
  }
  return result;
}

function normalizeSettings(raw) {
  if (raw === undefined) return { ok: true, value: [] };
  if (!Array.isArray(raw) || raw.length > PLUGIN_LIMITS.settingsPerPlugin) {
    return { ok: false, error: "设置字段数量无效" };
  }
  const fields = [];
  for (const field of raw) {
    const normalized = normalizeSetting(field);
    if (!normalized) return { ok: false, error: "设置字段格式或默认值无效" };
    if (fields.some((entry) => entry.key === normalized.key)) {
      return { ok: false, error: "设置字段的 key 不能重复" };
    }
    fields.push(normalized);
  }
  return { ok: true, value: fields };
}

/** 校验并规范化静态清单；绝不执行其中的内容。 */
export function normalizePluginManifest(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: "插件清单必须是对象" };
  const id = normalizeText(raw.id, 128);
  const name = normalizeText(raw.name, 40);
  const version = normalizeText(raw.version, 30);
  const description = normalizeText(raw.description ?? "", 200);
  const author = normalizeText(raw.author ?? "", 80);
  if (!id || !ID_PATTERN.test(id)) return { ok: false, error: "插件 ID 应使用 local.example.name 形式" };
  if (!name) return { ok: false, error: "插件名称不能为空" };
  if (!version || !VERSION_PATTERN.test(version)) return { ok: false, error: "版本号应使用 1.0.0 形式" };
  if (description === null || author === null) return { ok: false, error: "插件说明或作者信息过长" };
  if (raw.apiVersion !== PLUGIN_API_VERSION) return { ok: false, error: "插件 API 版本不受支持" };
  if (!Array.isArray(raw.permissions) || raw.permissions.some((entry) => typeof entry !== "string" || !PERMISSIONS.has(entry))) {
    return { ok: false, error: "插件包含未知权限" };
  }
  const permissions = [...new Set(raw.permissions)];
  const hosts = normalizeHosts(raw.hosts);
  if (!hosts.ok) return hosts;
  if (!isPlainObject(raw.contributes) || !isPlainObject(raw.contributes.widget)) {
    return { ok: false, error: "插件必须声明一个页面小组件" };
  }
  const { slot, size } = raw.contributes.widget;
  if (slot !== "main.afterShortcuts" || !["half", "full"].includes(size)) {
    return { ok: false, error: "插件槽位或尺寸不受支持" };
  }
  const settings = normalizeSettings(raw.settings);
  if (!settings.ok) return settings;
  return {
    ok: true,
    value: {
      id, name, version, description, author,
      apiVersion: PLUGIN_API_VERSION,
      permissions,
      hosts: hosts.value,
      contributes: { widget: { slot, size } },
      settings: settings.value
    }
  };
}

export function normalizePluginPackage(raw) {
  if (!isPlainObject(raw) || raw.format !== PLUGIN_FORMAT || raw.formatVersion !== PLUGIN_FORMAT_VERSION) {
    return { ok: false, error: "不是受支持的清简新标签页插件包" };
  }
  const manifest = normalizePluginManifest(raw.manifest);
  if (!manifest.ok) return manifest;
  if (!isPlainObject(raw.files)) return { ok: false, error: "插件包缺少文件列表" };
  const names = Object.keys(raw.files);
  if (names.some((name) => !["plugin.js", "style.css"].includes(name))) {
    return { ok: false, error: "插件包只允许 plugin.js 与 style.css" };
  }
  const source = raw.files["plugin.js"];
  const style = raw.files["style.css"] === undefined ? "" : raw.files["style.css"];
  if (typeof source !== "string" || !source.trim()) return { ok: false, error: "插件入口源码不能为空" };
  if (typeof style !== "string") return { ok: false, error: "插件样式必须是字符串" };
  if (byteLength(source) > PLUGIN_LIMITS.sourceBytes) return { ok: false, error: "插件源码超过 256 KiB" };
  if (byteLength(style) > PLUGIN_LIMITS.styleBytes) return { ok: false, error: "插件样式超过 64 KiB" };
  return {
    ok: true,
    value: {
      format: PLUGIN_FORMAT,
      formatVersion: PLUGIN_FORMAT_VERSION,
      manifest: manifest.value,
      files: { "plugin.js": source, "style.css": style }
    }
  };
}

export function parsePluginPackage(text) {
  if (typeof text !== "string") return { ok: false, error: "插件包内容无效" };
  if (byteLength(text) > PLUGIN_LIMITS.packageBytes) return { ok: false, error: "插件包超过 512 KiB" };
  try {
    return normalizePluginPackage(JSON.parse(text));
  } catch {
    return { ok: false, error: "插件包不是有效的 JSON" };
  }
}

export function serializePluginPackage(pkg) {
  const result = normalizePluginPackage(pkg);
  if (!result.ok) throw new Error(result.error);
  return JSON.stringify(result.value, null, 2);
}

export function createPluginId() {
  const random = Math.random().toString(36).slice(2, 9);
  return `local.d${Date.now().toString(36)}.${random}`;
}

export function defaultPluginManifest() {
  return {
    id: createPluginId(),
    name: "我的插件",
    version: "1.0.0",
    description: "一个本地自定义插件。",
    author: "",
    apiVersion: PLUGIN_API_VERSION,
    permissions: ["storage"],
    hosts: [],
    contributes: { widget: { slot: "main.afterShortcuts", size: "full" } },
    settings: []
  };
}

export function defaultPluginSettings(manifest) {
  return Object.fromEntries((manifest.settings || []).map((field) => [field.key, structuredClone(field.default)]));
}

export function normalizePluginSettings(manifest, raw) {
  const source = isPlainObject(raw) ? raw : {};
  const value = {};
  for (const field of manifest.settings || []) {
    const candidate = source[field.key] === undefined ? field.default : source[field.key];
    if (field.type === "boolean" && typeof candidate === "boolean") value[field.key] = candidate;
    else if (field.type === "string" && typeof candidate === "string" && candidate.length <= field.maxLength) value[field.key] = candidate;
    else if (field.type === "number" && Number.isFinite(candidate)
      && candidate >= field.minimum && candidate <= field.maximum) value[field.key] = candidate;
    else if (field.type === "select" && field.options.some((option) => option.value === candidate)) value[field.key] = candidate;
    else value[field.key] = structuredClone(field.default);
  }
  return value;
}

function sanitizePluginMap(raw) {
  if (!isPlainObject(raw)) return {};
  const result = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!ID_PATTERN.test(id) || !isPlainObject(value) || !isSafeJsonValue(value)) continue;
    if (jsonByteLength(value) > PLUGIN_LIMITS.dataBytesPerPlugin) continue;
    result[id] = value;
  }
  return result;
}

export const sanitizePluginSettingsMap = sanitizePluginMap;
export const sanitizePluginDataMap = sanitizePluginMap;

export function sanitizePluginPrefs(raw) {
  return { enabled: !isPlainObject(raw) || raw.enabled !== false };
}

export function sanitizePluginRegistry(raw) {
  if (!Array.isArray(raw)) return [];
  const result = [];
  for (const record of raw) {
    if (!isPlainObject(record) || result.length >= PLUGIN_LIMITS.installed) continue;
    const manifest = normalizePluginManifest(record.manifest);
    if (!manifest.ok || record.id !== manifest.value.id || result.some((entry) => entry.id === record.id)
      || !HASH_PATTERN.test(record.contentHash || "")) continue;
    const installedAt = Number.isFinite(record.installedAt) && record.installedAt > 0 ? record.installedAt : Date.now();
    const grants = isPlainObject(record.grants) ? record.grants : {};
    const grantedPermissions = Array.isArray(grants.permissions)
      ? grants.permissions.filter((entry) => manifest.value.permissions.includes(entry)) : [];
    const grantedHosts = Array.isArray(grants.hosts)
      ? grants.hosts.filter((entry) => manifest.value.hosts.includes(entry)) : [];
    const fullyGranted = manifest.value.permissions.every((entry) => grantedPermissions.includes(entry))
      && manifest.value.hosts.every((entry) => grantedHosts.includes(entry));
    result.push({
      id: manifest.value.id,
      manifest: manifest.value,
      installedAt,
      updatedAt: Number.isFinite(record.updatedAt) ? record.updatedAt : installedAt,
      enabled: fullyGranted && record.enabled === true,
      contentHash: record.contentHash,
      previousContentHash: HASH_PATTERN.test(record.previousContentHash || "") ? record.previousContentHash : undefined,
      grants: { permissions: grantedPermissions, hosts: grantedHosts }
    });
  }
  return result;
}

export function permissionDiff(previous, next) {
  const beforePermissions = new Set(previous.permissions || []);
  const beforeHosts = new Set(previous.hosts || []);
  const afterPermissions = new Set(next.permissions || []);
  const afterHosts = new Set(next.hosts || []);
  return {
    permissions: [...afterPermissions].filter((entry) => !beforePermissions.has(entry)),
    hosts: [...afterHosts].filter((entry) => !beforeHosts.has(entry))
  };
}

export function isValidDataKey(key) {
  return typeof key === "string" && DATA_KEY_PATTERN.test(key) && !FORBIDDEN_KEYS.has(key);
}

export function isHostAllowed(url, hosts) {
  try {
    const target = new URL(url);
    return (hosts || []).some((pattern) => {
      if (typeof pattern !== "string" || !pattern.endsWith("/*")) return false;
      try {
        return new URL(pattern.slice(0, -1)).origin === target.origin;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}
