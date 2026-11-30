import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PLUGIN_API_VERSION,
  PLUGIN_FORMAT,
  PLUGIN_FORMAT_VERSION,
  PLUGIN_LIMITS,
  byteLength,
  defaultPluginManifest,
  defaultPluginSettings,
  isHostAllowed,
  isSafeJsonValue,
  isValidDataKey,
  jsonByteLength,
  normalizePluginManifest,
  normalizePluginPackage,
  normalizePluginSettings,
  parsePluginPackage,
  permissionDiff,
  sanitizePluginDataMap,
  sanitizePluginPrefs,
  sanitizePluginRegistry,
  sanitizePluginSettingsMap,
  serializePluginPackage
} from "../../src/features/plugin-manager/plugin-model.js";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const RESERVED_KEYS = ["__proto__", "prototype", "constructor"];

function validManifest(overrides = {}) {
  return {
    id: "local.example.quick-note",
    name: "随手记",
    version: "1.0.0",
    description: "一个本地插件",
    author: "Local Developer",
    apiVersion: PLUGIN_API_VERSION,
    permissions: ["storage"],
    hosts: [],
    contributes: { widget: { slot: "main.afterShortcuts", size: "full" } },
    settings: [],
    ...overrides
  };
}

function validPackage(overrides = {}) {
  return {
    format: PLUGIN_FORMAT,
    formatVersion: PLUGIN_FORMAT_VERSION,
    manifest: validManifest(),
    files: {
      "plugin.js": "definePlugin({ activate() {} });",
      "style.css": ".note { display: grid; }"
    },
    ...overrides
  };
}

function validRegistryRecord(overrides = {}) {
  const manifest = validManifest();
  return {
    id: manifest.id,
    manifest,
    installedAt: 100,
    updatedAt: 200,
    enabled: false,
    contentHash: HASH_A,
    previousContentHash: HASH_B,
    grants: { permissions: ["storage"], hosts: [] },
    ...overrides
  };
}

function settingFields() {
  return [
    { key: "enabled", type: "boolean", title: "启用", default: true },
    { key: "title", type: "string", title: "标题", default: "短", maxLength: 5 },
    { key: "count", type: "number", title: "数量", default: 2, minimum: 0, maximum: 10, step: 1 },
    {
      key: "mode",
      type: "select",
      title: "模式",
      default: "compact",
      options: [
        { value: "compact", label: "紧凑" },
        { value: "full", label: "完整" }
      ]
    }
  ];
}

test("parsePluginPackage：接受合法包，规范化并丢弃未知字段", () => {
  const pkg = validPackage();
  pkg.manifest.id = "  local.example.quick-note  ";
  pkg.manifest.permissions = ["storage", "storage"];
  pkg.manifest.extra = "不进入清单";
  pkg.extra = "不进入包";
  delete pkg.manifest.hosts;
  delete pkg.manifest.settings;

  const result = parsePluginPackage(JSON.stringify(pkg));
  assert.equal(result.ok, true);
  assert.equal(result.value.manifest.id, "local.example.quick-note");
  assert.deepEqual(result.value.manifest.permissions, ["storage"]);
  assert.deepEqual(result.value.manifest.hosts, []);
  assert.deepEqual(result.value.manifest.settings, []);
  assert.equal(result.value.manifest.extra, undefined);
  assert.equal(result.value.extra, undefined);
  assert.equal(result.value.files["plugin.js"], pkg.files["plugin.js"]);
});

test("serializePluginPackage：导出后可重新解析，非法包会抛错", () => {
  const normalized = normalizePluginPackage(validPackage()).value;
  const serialized = serializePluginPackage(validPackage());
  assert.deepEqual(parsePluginPackage(serialized), { ok: true, value: normalized });
  assert.throws(() => serializePluginPackage(validPackage({ files: { "plugin.js": " " } })), /源码/);
});

test("parsePluginPackage：拒绝非字符串、无效 JSON 和不支持的格式", () => {
  for (const input of [null, {}, 42]) {
    assert.match(parsePluginPackage(input).error, /内容无效/);
  }
  assert.match(parsePluginPackage("not json").error, /JSON/);
  for (const pkg of [
    null,
    [],
    validPackage({ format: "other" }),
    validPackage({ formatVersion: 2 })
  ]) {
    assert.equal(normalizePluginPackage(pkg).ok, false);
    if (pkg !== null) assert.equal(parsePluginPackage(JSON.stringify(pkg)).ok, false);
  }
});

test("normalizePluginPackage：拒绝缺文件、空源码、非法样式与路径穿越", () => {
  const invalid = [
    validPackage({ files: null }),
    validPackage({ files: {} }),
    validPackage({ files: { "plugin.js": "  \n" } }),
    validPackage({ files: { "plugin.js": 42 } }),
    validPackage({ files: { "plugin.js": "ok", "style.css": 42 } }),
    validPackage({ files: { "plugin.js": "ok", "../evil.js": "bad" } }),
    validPackage({ files: { "plugin.js": "ok", "index.html": "bad" } })
  ];
  for (const pkg of invalid) {
    assert.equal(normalizePluginPackage(pkg).ok, false, JSON.stringify(pkg.files));
  }
});

test("normalizePluginPackage：显式 null 样式必须拒绝，不能当成缺省空样式", () => {
  const result = normalizePluginPackage(validPackage({
    files: { "plugin.js": "ok", "style.css": null }
  }));
  assert.equal(result.ok, false);
});

test("包大小：按 UTF-8 字节允许恰好 512 KiB，超过一字节即拒绝", () => {
  const emptyPadding = JSON.stringify({ ...validPackage(), padding: "" });
  const paddingLength = PLUGIN_LIMITS.packageBytes - byteLength(emptyPadding);
  const atLimit = JSON.stringify({ ...validPackage(), padding: "x".repeat(paddingLength) });
  const overLimit = JSON.stringify({ ...validPackage(), padding: "x".repeat(paddingLength + 1) });

  assert.equal(byteLength(atLimit), PLUGIN_LIMITS.packageBytes);
  assert.equal(parsePluginPackage(atLimit).ok, true);
  assert.equal(byteLength(overLimit), PLUGIN_LIMITS.packageBytes + 1);
  assert.match(parsePluginPackage(overLimit).error, /512 KiB/);
});

test("源码与样式大小：允许等于上限，超过一字节即拒绝", () => {
  const sourceAtLimit = "x".repeat(PLUGIN_LIMITS.sourceBytes);
  const styleAtLimit = "x".repeat(PLUGIN_LIMITS.styleBytes);
  assert.equal(normalizePluginPackage(validPackage({
    files: { "plugin.js": sourceAtLimit, "style.css": "" }
  })).ok, true);
  assert.match(normalizePluginPackage(validPackage({
    files: { "plugin.js": `${sourceAtLimit}x`, "style.css": "" }
  })).error, /256 KiB/);
  assert.equal(normalizePluginPackage(validPackage({
    files: { "plugin.js": "ok", "style.css": styleAtLimit }
  })).ok, true);
  assert.match(normalizePluginPackage(validPackage({
    files: { "plugin.js": "ok", "style.css": `${styleAtLimit}x` }
  })).error, /64 KiB/);
});

test("manifest ID：接受有界反向域名，拒绝非法片段和超长值", () => {
  const longest = `a.${"b".repeat(126)}`;
  for (const id of ["a.b", "local.example.quick-note", "com.example.123", longest]) {
    assert.equal(normalizePluginManifest(validManifest({ id })).ok, true, id);
  }
  for (const id of [
    "",
    "localhost",
    "1local.example",
    "Local.example",
    "local..example",
    "local.example.",
    "-local.example",
    "local.exa mple",
    `a.${"b".repeat(127)}`
  ]) {
    assert.equal(normalizePluginManifest(validManifest({ id })).ok, false, id);
  }
});

test("版本与 API：只接受无前导零的三段版本和当前 API", () => {
  for (const version of ["0.0.0", "1.2.3", "10.20.30"]) {
    assert.equal(normalizePluginManifest(validManifest({ version })).ok, true, version);
  }
  for (const version of ["", "1.0", "1.0.0.0", "01.0.0", "1.0.0-beta", "v1.0.0", "-1.0.0"]) {
    assert.equal(normalizePluginManifest(validManifest({ version })).ok, false, version);
  }
  for (const apiVersion of [undefined, 0, 2, "1"]) {
    assert.equal(normalizePluginManifest(validManifest({ apiVersion })).ok, false);
  }
});

test("manifest：拒绝空名称、未知权限、超长文本与不支持的 widget", () => {
  for (const manifest of [
    validManifest({ name: "  " }),
    validManifest({ description: "x".repeat(201) }),
    validManifest({ author: "x".repeat(81) }),
    validManifest({ permissions: undefined }),
    validManifest({ permissions: ["storage", "camera"] }),
    validManifest({ contributes: null }),
    validManifest({ contributes: { widget: { slot: "other", size: "full" } } }),
    validManifest({ contributes: { widget: { slot: "main.afterShortcuts", size: "third" } } })
  ]) {
    assert.equal(normalizePluginManifest(manifest).ok, false);
  }
});

test("hosts：规范化 HTTPS 和本机 HTTP，并按 origin 去重", () => {
  const result = normalizePluginManifest(validManifest({
    hosts: [
      "https://example.com/*",
      "https://example.com:443/*",
      "http://localhost:3000/*",
      "http://127.0.0.1:8080/*",
      "http://[::1]:3000/*"
    ]
  }));
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.hosts, [
    "https://example.com/*",
    "http://localhost:3000/*",
    "http://127.0.0.1:8080/*",
    "http://[::1]:3000/*"
  ]);
});

test("hosts：拒绝远程 HTTP、凭据、泛域名、路径模式、非法值和超量", () => {
  const invalidHosts = [
    "http://example.com/*",
    "https://user:pass@example.com/*",
    "https://*.example.com/*",
    "https://example.com/path/*",
    "https://example.com",
    "ftp://example.com/*",
    "https://example.com/*extra",
    42
  ];
  for (const host of invalidHosts) {
    assert.equal(normalizePluginManifest(validManifest({ hosts: [host] })).ok, false, String(host));
  }
  const tooMany = Array.from({ length: PLUGIN_LIMITS.hostsPerPlugin + 1 }, (_, i) => `https://host-${i}.example/*`);
  assert.match(normalizePluginManifest(validManifest({ hosts: tooMany })).error, /数量/);
});

test("settings：支持四种字段，并能生成各自默认值", () => {
  const result = normalizePluginManifest(validManifest({ settings: settingFields() }));
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.settings[1], {
    key: "title", type: "string", title: "标题", default: "短", maxLength: 5
  });
  assert.deepEqual(defaultPluginSettings(result.value), {
    enabled: true,
    title: "短",
    count: 2,
    mode: "compact"
  });
});

test("settings：拒绝非法或重复 key、空标题和错误类型默认值", () => {
  const base = { key: "field", type: "string", title: "字段", default: "" };
  const invalidFields = [
    { ...base, key: "" },
    { ...base, key: "Bad" },
    { ...base, key: "bad_key" },
    { ...base, title: "" },
    { ...base, type: "unknown" },
    { key: "flag", type: "boolean", title: "开关", default: "true" }
  ];
  for (const field of invalidFields) {
    assert.match(normalizePluginManifest(validManifest({ settings: [field] })).error, /设置/);
  }
  assert.match(normalizePluginManifest(validManifest({ settings: [base, { ...base }] })).error, /重复/);
  const tooMany = Array.from({ length: PLUGIN_LIMITS.settingsPerPlugin + 1 }, (_, i) => ({
    key: `field-${i}`, type: "string", title: "字段", default: ""
  }));
  assert.match(normalizePluginManifest(validManifest({ settings: tooMany })).error, /数量/);
});

test("settings：校验字符串长度、数字范围步长和 select 选项", () => {
  const invalidFields = [
    { key: "text", type: "string", title: "文本", default: "too long", maxLength: 2 },
    { key: "text", type: "string", title: "文本", default: "", maxLength: -1 },
    { key: "text", type: "string", title: "文本", default: "", maxLength: 4097 },
    { key: "text", type: "string", title: "文本", default: "", maxLength: 1.5 },
    { key: "count", type: "number", title: "数量", default: 11, minimum: 0, maximum: 10 },
    { key: "count", type: "number", title: "数量", default: 1, minimum: 2, maximum: 1 },
    { key: "count", type: "number", title: "数量", default: 1, step: 0 },
    { key: "count", type: "number", title: "数量", default: Infinity },
    { key: "mode", type: "select", title: "模式", default: "x", options: [] },
    {
      key: "mode", type: "select", title: "模式", default: "x",
      options: [{ value: "x", label: "一" }, { value: "x", label: "二" }]
    },
    { key: "mode", type: "select", title: "模式", default: "y", options: [{ value: "x", label: "一" }] }
  ];
  for (const field of invalidFields) {
    assert.equal(normalizePluginManifest(validManifest({ settings: [field] })).ok, false, JSON.stringify(field));
  }
});

test("normalizePluginSettings：合法值保留，非法值回退且忽略未知键", () => {
  const manifest = normalizePluginManifest(validManifest({ settings: settingFields() })).value;
  assert.deepEqual(normalizePluginSettings(manifest, {
    enabled: false,
    title: "合法",
    count: 9,
    mode: "full",
    unknown: "丢弃"
  }), {
    enabled: false,
    title: "合法",
    count: 9,
    mode: "full"
  });
  assert.deepEqual(normalizePluginSettings(manifest, {
    enabled: "false",
    title: "123456",
    count: 11,
    mode: "other"
  }), defaultPluginSettings(manifest));
});

test("defaultPluginManifest：默认清单本身可通过校验", () => {
  const manifest = defaultPluginManifest();
  const result = normalizePluginManifest(manifest);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, manifest);
  assert.match(manifest.id, /^local\.[a-z0-9-]+\.[a-z0-9-]+$/);
});

test("JSON 工具：按 UTF-8 计字节，循环结构返回 Infinity", () => {
  assert.equal(byteLength("abc"), 3);
  assert.equal(byteLength("界"), 3);
  assert.equal(jsonByteLength({ text: "界" }), byteLength(JSON.stringify({ text: "界" })));
  const cyclic = {};
  cyclic.self = cyclic;
  assert.equal(jsonByteLength(cyclic), Infinity);
});

test("isSafeJsonValue：接受有界 JSON，拒绝非 JSON、循环、过深和超量结构", () => {
  assert.equal(isSafeJsonValue({ null: null, bool: true, text: "字", number: 1.5, list: [1, "x"] }), true);
  assert.equal(isSafeJsonValue(Object.create(null)), true);
  for (const value of [undefined, () => {}, Symbol("x"), 1n, NaN, Infinity, new Date()]) {
    assert.equal(isSafeJsonValue(value), false);
  }
  assert.equal(isSafeJsonValue(new Array(2001).fill(null)), false);
  assert.equal(isSafeJsonValue(Object.fromEntries(Array.from({ length: 257 }, (_, i) => [`k${i}`, i]))), false);
  let deep = "value";
  for (let i = 0; i < 12; i += 1) deep = { deep };
  assert.equal(isSafeJsonValue(deep), false);
  const cyclic = {};
  cyclic.self = cyclic;
  assert.equal(isSafeJsonValue(cyclic), false);
});

test("isSafeJsonValue：拒绝所有原型污染保留键且不修改全局原型", () => {
  for (const key of RESERVED_KEYS) {
    const direct = JSON.parse(`{"${key}":{"polluted":true}}`);
    const nested = JSON.parse(`{"safe":{"${key}":{"polluted":true}}}`);
    assert.equal(isSafeJsonValue(direct), false, key);
    assert.equal(isSafeJsonValue(nested), false, key);
    assert.equal({}.polluted, undefined);
  }
  assert.equal(isSafeJsonValue({ "__proto__": { polluted: true } }), false);
});

test("设置 key：拒绝所有原型污染保留键，避免设置随后被安全清洗丢弃", () => {
  const accepted = RESERVED_KEYS.filter((key) => normalizePluginManifest(validManifest({
    settings: [{ key, type: "string", title: "字段", default: "" }]
  })).ok);
  assert.deepEqual(accepted, []);
});

test("设置与数据 map：过滤非法 ID、非对象、危险 JSON 和超大值", () => {
  const oversized = { text: "x".repeat(PLUGIN_LIMITS.dataBytesPerPlugin) };
  const polluted = JSON.parse('{"__proto__":{"polluted":true}}');
  for (const sanitize of [sanitizePluginSettingsMap, sanitizePluginDataMap]) {
    assert.deepEqual(sanitize({
      "local.example.valid": { note: "ok" },
      "not-valid": { note: "bad id" },
      "local.example.array": [],
      "local.example.polluted": polluted,
      "local.example.large": oversized
    }), {
      "local.example.valid": { note: "ok" }
    });
    assert.deepEqual(sanitize(null), {});
  }
});

test("设置与数据 map：单插件值允许恰好 64 KiB，超一字节即丢弃", () => {
  const id = "local.example.valid";
  const paddingLength = PLUGIN_LIMITS.dataBytesPerPlugin - jsonByteLength({ text: "" });
  const atLimit = { text: "x".repeat(paddingLength) };
  const overLimit = { text: "x".repeat(paddingLength + 1) };
  assert.equal(jsonByteLength(atLimit), PLUGIN_LIMITS.dataBytesPerPlugin);
  for (const sanitize of [sanitizePluginSettingsMap, sanitizePluginDataMap]) {
    assert.deepEqual(sanitize({ [id]: atLimit }), { [id]: atLimit });
    assert.deepEqual(sanitize({ [id]: overLimit }), {});
  }
});

test("sanitizePluginPrefs：只有显式 false 会暂停插件系统", () => {
  for (const raw of [null, undefined, {}, { enabled: true }, { enabled: 0 }, "bad"]) {
    assert.deepEqual(sanitizePluginPrefs(raw), { enabled: true });
  }
  assert.deepEqual(sanitizePluginPrefs({ enabled: false }), { enabled: false });
});

test("sanitizePluginRegistry：保留合法记录并过滤伪造授权和多余字段", () => {
  const manifest = validManifest({
    permissions: ["storage", "navigation"],
    hosts: ["https://api.example.com/*"]
  });
  const [record] = sanitizePluginRegistry([validRegistryRecord({
    manifest,
    enabled: true,
    grants: {
      permissions: ["storage", "navigation", "camera"],
      hosts: ["https://api.example.com/*", "https://evil.example/*"]
    },
    extra: "丢弃"
  })]);
  assert.equal(record.enabled, true);
  assert.deepEqual(record.grants, {
    permissions: ["storage", "navigation"],
    hosts: ["https://api.example.com/*"]
  });
  assert.equal(record.contentHash, HASH_A);
  assert.equal(record.previousContentHash, HASH_B);
  assert.equal(record.extra, undefined);
});

test("sanitizePluginRegistry：丢弃无效记录，修补时间并禁用授权不完整项", () => {
  const mismatch = validRegistryRecord({ id: "local.example.other" });
  const badHash = validRegistryRecord({ contentHash: "not-a-hash" });
  const badManifest = validRegistryRecord({ manifest: validManifest({ version: "bad" }) });
  const repaired = validRegistryRecord({
    installedAt: -1,
    updatedAt: "bad",
    enabled: true,
    grants: { permissions: [], hosts: [] },
    previousContentHash: "bad"
  });
  const before = Date.now();
  const result = sanitizePluginRegistry([null, mismatch, badHash, badManifest, repaired]);
  const after = Date.now();
  assert.equal(result.length, 1);
  assert.ok(result[0].installedAt >= before && result[0].installedAt <= after);
  assert.equal(result[0].updatedAt, result[0].installedAt);
  assert.equal(result[0].enabled, false);
  assert.equal(result[0].previousContentHash, undefined);
  assert.deepEqual(sanitizePluginRegistry({}), []);
});

test("sanitizePluginRegistry：重复 ID 只保留第一条有效记录", () => {
  const result = sanitizePluginRegistry([
    validRegistryRecord({ contentHash: HASH_A }),
    validRegistryRecord({ contentHash: HASH_B, enabled: true })
  ]);
  assert.equal(result.length, 1);
  assert.equal(result[0].contentHash, HASH_A);
});

test("sanitizePluginRegistry：最多保留 50 条有效记录", () => {
  const records = Array.from({ length: PLUGIN_LIMITS.installed + 5 }, (_, i) => {
    const id = `local.example.plugin-${i}`;
    return validRegistryRecord({ id, manifest: validManifest({ id }) });
  });
  const result = sanitizePluginRegistry(records);
  assert.equal(result.length, PLUGIN_LIMITS.installed);
  assert.equal(result[0].id, "local.example.plugin-0");
  assert.equal(result.at(-1).id, "local.example.plugin-49");
});

test("permissionDiff：只报告新增权限和 hosts，顺序稳定且不提删除项", () => {
  assert.deepEqual(permissionDiff({
    permissions: ["storage", "navigation"],
    hosts: ["https://a.example/*", "https://old.example/*"]
  }, {
    permissions: ["storage", "storage"],
    hosts: ["https://a.example/*", "https://b.example/*"]
  }), {
    permissions: [],
    hosts: ["https://b.example/*"]
  });
  assert.deepEqual(permissionDiff({}, {
    permissions: ["navigation"],
    hosts: ["https://new.example/*"]
  }), {
    permissions: ["navigation"],
    hosts: ["https://new.example/*"]
  });
});

test("isValidDataKey：执行字符白名单和 1–64 字符边界", () => {
  for (const key of ["a", "A", "0", "A.b_c-9", "a".repeat(64)]) {
    assert.equal(isValidDataKey(key), true, key);
  }
  for (const key of ["", "-a", "_a", ".a", "a b", "a/b", "a".repeat(65), null, 1]) {
    assert.equal(isValidDataKey(key), false, String(key));
  }
});

test("isValidDataKey：拒绝所有原型污染保留键，与 JSON 清洗规则一致", () => {
  const accepted = RESERVED_KEYS.filter((key) => isValidDataKey(key));
  assert.deepEqual(accepted, []);
});

test("isHostAllowed：同 origin 的所有路径都匹配，默认端口等价", () => {
  const hosts = ["https://example.com/*", "http://localhost:3000/*"];
  for (const url of [
    "https://example.com/",
    "https://example.com/a/b?q=1#hash",
    "https://example.com:443/path",
    "http://localhost:3000/api"
  ]) {
    assert.equal(isHostAllowed(url, hosts), true, url);
  }
  assert.equal(isHostAllowed("https://example.com/path", ["https://example.com:443/*"]), true);
});

test("isHostAllowed：拒绝不同 origin、非法 URL 与畸形授权模式", () => {
  const hosts = ["https://example.com/*", "http://localhost:3000/*"];
  for (const url of [
    "https://sub.example.com/",
    "http://example.com/",
    "https://example.com:444/",
    "http://localhost:3001/",
    "not a url",
    ""
  ]) {
    assert.equal(isHostAllowed(url, hosts), false, url);
  }
  for (const pattern of [null, 42, "https://example.com", "not a url/*", "https://exa mple.com/*"]) {
    assert.equal(isHostAllowed("https://example.com/path", [pattern]), false, String(pattern));
  }
  assert.equal(isHostAllowed("https://example.com", undefined), false);
});
