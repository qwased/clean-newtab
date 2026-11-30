import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiBroker } from "../../src/features/plugin-manager/runtime/api-broker.js";

function makeRecord({ permissions = [], hosts = [] } = {}) {
  return {
    id: "local.example.broker",
    manifest: {
      id: "local.example.broker",
      permissions,
      hosts,
      contributes: { widget: { slot: "main.afterShortcuts", size: "full" } }
    },
    grants: { permissions, hosts }
  };
}

function makeBroker({ permissions = [], hosts = [], preview = true, active = () => true, notify = () => {} } = {}) {
  return new ApiBroker({
    service: {},
    record: makeRecord({ permissions, hosts }),
    preview,
    isActive: active,
    notify
  });
}

test("能力代理：未声明存储权限时拒绝访问", async () => {
  const broker = makeBroker();
  await assert.rejects(
    () => broker.handle({ method: "storage.get", params: { key: "note", fallback: "" } }),
    (error) => error.code === "PERMISSION_DENIED"
  );
});

test("能力代理：预览存储按实例隔离并支持增删清空", async () => {
  const first = makeBroker({ permissions: ["storage"] });
  const second = makeBroker({ permissions: ["storage"] });
  await first.handle({ method: "storage.set", params: { key: "note", value: "甲" } });
  assert.equal(await first.handle({ method: "storage.get", params: { key: "note", fallback: "" } }), "甲");
  assert.equal(await second.handle({ method: "storage.get", params: { key: "note", fallback: "乙" } }), "乙");
  await first.handle({ method: "storage.remove", params: { key: "note" } });
  assert.equal(await first.handle({ method: "storage.get", params: { key: "note", fallback: "空" } }), "空");
});

test("能力代理：实例停止后，即使曾经授权也拒绝新请求", async () => {
  let active = true;
  const broker = makeBroker({ permissions: ["storage"], active: () => active });
  active = false;
  await assert.rejects(
    () => broker.handle({ method: "storage.get", params: { key: "note", fallback: "" } }),
    (error) => error.code === "INSTANCE_STOPPED"
  );
});

test("能力代理：提示为纯文本且限频", async () => {
  const messages = [];
  const broker = makeBroker({ notify: (message) => messages.push(message) });
  for (let index = 0; index < 5; index += 1) {
    await broker.handle({ method: "ui.notify", params: { message: ` 提示 ${index} ` } });
  }
  assert.equal(messages[0], "提示 0");
  await assert.rejects(
    () => broker.handle({ method: "ui.notify", params: { message: "太多" } }),
    (error) => error.code === "RATE_LIMITED"
  );
});

test("能力代理：未授权网络来源在 fetch 之前被拒绝", async () => {
  let requested = false;
  const original = globalThis.fetch;
  globalThis.fetch = async () => { requested = true; };
  try {
    const broker = makeBroker({ hosts: ["https://api.example.com/*"] });
    await assert.rejects(
      () => broker.handle({ method: "network.fetch", params: { url: "https://other.example/", options: {} } }),
      (error) => error.code === "HOST_DENIED"
    );
    assert.equal(requested, false);
  } finally {
    globalThis.fetch = original;
  }
});

test("能力代理：授权网络请求无凭据、拒绝重定向且只返回白名单字段", async () => {
  const original = globalThis.fetch;
  let init;
  globalThis.fetch = async (url, options) => {
    init = options;
    return new Response('{"today":"ok"}', {
      status: 200,
      headers: { "content-type": "application/json", "set-cookie": "secret=1", etag: "v1" }
    });
  };
  try {
    const broker = makeBroker({ hosts: ["https://api.example.com/*"] });
    const result = await broker.handle({
      method: "network.fetch",
      params: { url: "https://api.example.com/today", options: { responseType: "json" } }
    });
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.equal(init.referrerPolicy, "no-referrer");
    assert.deepEqual(result.body, { today: "ok" });
    assert.equal(result.headers.etag, "v1");
    assert.equal(result.headers["set-cookie"], undefined);
    assert.equal(result.headers["content-type"], "application/json");
  } finally {
    globalThis.fetch = original;
  }
});
