import assert from "node:assert/strict";
import { test } from "node:test";
import { PLUGIN_LIMITS, jsonByteLength } from "../../src/features/plugin-manager/plugin-model.js";
import {
  PLUGIN_CHANNEL,
  PLUGIN_PROTOCOL_VERSION,
  createPluginMessage,
  normalizePluginMessage
} from "../../src/features/plugin-manager/runtime/message-protocol.js";

const CHILD_TYPES = ["ready", "running", "error", "request", "stopped", "resize"];
const PARENT_TYPES = ["init", "response", "event", "stop"];

function validMessage(overrides = {}) {
  return createPluginMessage({
    type: "ready",
    pluginId: "local.example.test",
    instanceId: "instance-1",
    sessionToken: "session-1",
    requestId: "request-1",
    payload: null,
    ...overrides
  });
}

function messageAtLimit(type, direction, limit, extraBytes = 0) {
  const base = validMessage({ type, requestId: "", payload: "" });
  const empty = normalizePluginMessage(base, direction);
  assert.ok(empty, "空载荷消息必须合法");
  const payloadLength = limit - jsonByteLength(empty) + extraBytes;
  assert.ok(payloadLength >= 0);
  return { ...base, payload: "x".repeat(payloadLength) };
}

test("createPluginMessage：生成固定信封并补默认 requestId 与 payload", () => {
  assert.deepEqual(createPluginMessage({
    type: "ready",
    pluginId: "local.example.test",
    instanceId: "instance-1",
    sessionToken: "session-1"
  }), {
    channel: PLUGIN_CHANNEL,
    protocolVersion: PLUGIN_PROTOCOL_VERSION,
    type: "ready",
    pluginId: "local.example.test",
    instanceId: "instance-1",
    sessionToken: "session-1",
    requestId: "",
    payload: null
  });
});

test("协议类型：沙箱到宿主的六种类型不能反向使用", () => {
  for (const type of CHILD_TYPES) {
    const raw = validMessage({ type, payload: { ok: true } });
    const normalized = normalizePluginMessage(raw, "child");
    assert.ok(normalized, type);
    assert.equal(normalized.type, type);
    assert.equal(normalizePluginMessage(raw, "parent"), null, type);
  }
  assert.ok(normalizePluginMessage(validMessage()), "默认方向为 child");
});

test("协议类型：宿主到沙箱的四种类型不能反向使用，未知类型被拒绝", () => {
  for (const type of PARENT_TYPES) {
    const raw = validMessage({ type, payload: { ok: true } });
    const normalized = normalizePluginMessage(raw, "parent");
    assert.ok(normalized, type);
    assert.equal(normalized.type, type);
    assert.equal(normalizePluginMessage(raw, "child"), null, type);
  }
  for (const direction of ["child", "parent"]) {
    assert.equal(normalizePluginMessage(validMessage({ type: "eval" }), direction), null);
  }
});

test("消息信封：拒绝非对象、伪造 channel 和不兼容协议版本", () => {
  for (const raw of [
    null,
    [],
    "message",
    { ...validMessage(), channel: "other" },
    { ...validMessage(), protocolVersion: 0 },
    { ...validMessage(), protocolVersion: "1" }
  ]) {
    assert.equal(normalizePluginMessage(raw, "child"), null);
  }
});

test("消息标识：三个 ID 均须为 1–160 字符，requestId 最长 80 字符", () => {
  for (const key of ["pluginId", "instanceId", "sessionToken"]) {
    for (const value of ["", "x".repeat(161), 42, null]) {
      assert.equal(normalizePluginMessage(validMessage({ [key]: value })), null, `${key}=${String(value)}`);
    }
  }
  for (const requestId of ["x".repeat(81), 42, null]) {
    assert.equal(normalizePluginMessage(validMessage({ requestId })), null);
  }
  assert.ok(normalizePluginMessage(validMessage({
    pluginId: "p".repeat(160),
    instanceId: "i".repeat(160),
    sessionToken: "s".repeat(160),
    requestId: "r".repeat(80)
  })));
});

test("消息载荷：拒绝非 JSON、循环结构和原型污染键", () => {
  const cyclic = {};
  cyclic.self = cyclic;
  const invalidPayloads = [
    undefined,
    () => {},
    Symbol("x"),
    1n,
    NaN,
    Infinity,
    new Date(),
    cyclic,
    ...["__proto__", "prototype", "constructor"].map((key) => JSON.parse(`{"${key}":{"polluted":true}}`))
  ];
  for (const payload of invalidPayloads) {
    const raw = { ...validMessage(), payload };
    assert.equal(normalizePluginMessage(raw), null);
    assert.equal({}.polluted, undefined);
  }
  assert.ok(normalizePluginMessage(validMessage({ payload: { list: [null, true, "字", 1] } })));
  const missingPayload = validMessage();
  delete missingPayload.payload;
  assert.equal(normalizePluginMessage(missingPayload), null);
});

test("消息规范化：重建信封、丢弃伪造附加字段并补空 requestId", () => {
  const raw = {
    ...validMessage({ type: "event", payload: { theme: "dark" } }),
    source: "forged",
    origin: "https://evil.example",
    extra: "drop"
  };
  delete raw.requestId;
  const normalized = normalizePluginMessage(raw, "parent");
  assert.deepEqual(normalized, {
    channel: PLUGIN_CHANNEL,
    protocolVersion: PLUGIN_PROTOCOL_VERSION,
    type: "event",
    pluginId: raw.pluginId,
    instanceId: raw.instanceId,
    sessionToken: raw.sessionToken,
    requestId: "",
    payload: { theme: "dark" }
  });
  assert.notEqual(normalized, raw);
});

test("普通消息大小：双向均允许恰好 64 KiB，超一字节或多字节超量即拒绝", () => {
  for (const [type, direction] of [["request", "child"], ["event", "parent"]]) {
    const atLimit = messageAtLimit(type, direction, PLUGIN_LIMITS.messageBytes);
    const normalized = normalizePluginMessage(atLimit, direction);
    assert.ok(normalized, `${direction}/${type} at limit`);
    assert.equal(jsonByteLength(normalized), PLUGIN_LIMITS.messageBytes);
    assert.equal(normalizePluginMessage(
      messageAtLimit(type, direction, PLUGIN_LIMITS.messageBytes, 1),
      direction
    ), null);
  }
  const unicode = validMessage({ type: "request", payload: "界".repeat(Math.ceil(PLUGIN_LIMITS.messageBytes / 3)) });
  assert.ok(unicode.payload.length < PLUGIN_LIMITS.messageBytes);
  assert.equal(normalizePluginMessage(unicode), null);
});

test("init 消息大小：使用 512 KiB 包上限而不是普通消息上限", () => {
  const atLimit = messageAtLimit("init", "parent", PLUGIN_LIMITS.packageBytes);
  const normalized = normalizePluginMessage(atLimit, "parent");
  assert.ok(normalized);
  assert.equal(jsonByteLength(normalized), PLUGIN_LIMITS.packageBytes);
  assert.ok(jsonByteLength(normalized) > PLUGIN_LIMITS.messageBytes);
  assert.equal(normalizePluginMessage(
    messageAtLimit("init", "parent", PLUGIN_LIMITS.packageBytes, 1),
    "parent"
  ), null);
  assert.equal(normalizePluginMessage(atLimit, "child"), null);
});
