import assert from "node:assert/strict";
import { test } from "node:test";
import { Store } from "../../src/core/store.js";
import { FakeArea } from "./helpers.js";

const toNumber = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

async function createStore(initial = {}) {
  const area = new FakeArea(initial);
  const store = new Store(area);
  store.define("count", { fallback: 0, sanitize: toNumber });
  store.define("name", { fallback: "默认" });
  await store.load();
  return { area, store };
}

test("load：缺失的键用默认值，已有的键经过清洗", async () => {
  const { store } = await createStore({ count: "42" });
  assert.equal(store.get("count"), 42);
  assert.equal(store.get("name"), "默认");
});

test("load：存储里的脏数据被清洗函数纠正", async () => {
  const { store } = await createStore({ count: "不是数字" });
  assert.equal(store.get("count"), 0);
});

test("define：同一个键不能声明两次；读写未声明的键会报错", async () => {
  const { store } = await createStore();
  assert.throws(() => store.define("count", { fallback: 1 }), /重复定义/);
  assert.throws(() => store.get("nope"), /未声明/);
  await assert.rejects(() => store.set("nope", 1), /未声明/);
});

test("set：内存立即生效，随后落盘", async () => {
  const { area, store } = await createStore();
  const write = store.set("count", 5);
  assert.equal(store.get("count"), 5);
  await write;
  assert.equal(area.data.count, 5);
});

test("patch：多个键一次写入", async () => {
  const { area, store } = await createStore();
  await store.patch({ count: 3, name: "新名字" });
  assert.deepEqual(area.writes, [{ count: 3, name: "新名字" }]);
});

test("onExternalChange：其它标签页写入时更新内存并通知", async () => {
  const { area, store } = await createStore();
  const seen = [];
  store.onExternalChange("count", (value) => seen.push(value));
  area.emitExternal({ count: "7" });
  assert.equal(store.get("count"), 7);
  assert.deepEqual(seen, [7]);
});

test("onExternalChange：值没有实际变化时不通知", async () => {
  const { area, store } = await createStore({ count: 7 });
  const seen = [];
  store.onExternalChange("count", (value) => seen.push(value));
  area.emitExternal({ count: 7 });
  area.emitExternal({ count: "7" });
  assert.deepEqual(seen, []);
});

test("onExternalChange：键被删除时回到默认值", async () => {
  const { area, store } = await createStore({ name: "自定义" });
  area.emitExternal({ name: undefined });
  assert.equal(store.get("name"), "默认");
});

test("onExternalChange：未声明的键被忽略；可以取消订阅", async () => {
  const { area, store } = await createStore();
  const seen = [];
  const off = store.onExternalChange("count", (value) => seen.push(value));
  area.emitExternal({ unknown: 1 });
  off();
  area.emitExternal({ count: 9 });
  assert.deepEqual(seen, []);
  assert.equal(store.get("count"), 9);
});

test("自己的写入不会被当成外部变更（回声抑制）", async () => {
  const { area, store } = await createStore();
  const seen = [];
  store.onExternalChange("count", (value) => seen.push(value));

  let release;
  area.gate = new Promise((resolve) => {
    release = resolve;
  });
  const write = store.set("count", 1);
  // 写入还没落盘时收到一条旧值的通知：不应覆盖刚写入内存的新值
  area.emitExternal({ count: 99 });
  assert.equal(store.get("count"), 1);
  assert.deepEqual(seen, []);

  release();
  await write;
  area.gate = null;
  // 落盘之后的外部变更照常处理
  area.emitExternal({ count: 2 });
  assert.equal(store.get("count"), 2);
  assert.deepEqual(seen, [2]);
});

test("merge：外部写入与当前值合并，而不是整体替换", async () => {
  const area = new FakeArea({ cache: { a: 1 } });
  const store = new Store(area);
  store.define("cache", { fallback: {}, merge: (current, incoming) => ({ ...current, ...incoming }) });
  await store.load();
  await store.set("cache", { a: 1, b: 2 });
  area.emitExternal({ cache: { c: 3 } });
  assert.deepEqual(store.get("cache"), { a: 1, b: 2, c: 3 });
});

test("reload：绕过内存重新读盘", async () => {
  const { area, store } = await createStore({ count: 1 });
  area.data.count = "8";
  assert.equal(store.get("count"), 1);
  assert.equal(await store.reload("count"), 8);
  assert.equal(store.get("count"), 8);
});

test("readRaw / writeRaw：不需要声明，也不进内存", async () => {
  const { area, store } = await createStore();
  assert.equal(await store.readRaw("blob"), null);
  assert.equal(await store.readRaw("blob", "x"), "x");
  await store.writeRaw("blob", { big: true });
  assert.deepEqual(area.data.blob, { big: true });
  assert.deepEqual(await store.readRaw("blob"), { big: true });
});

test("commitChecked：落盘成功后才更新内存", async () => {
  const { area, store } = await createStore({ count: 1 });
  let release;
  area.gate = new Promise((resolve) => { release = resolve; });
  const write = store.commitChecked({ count: 2 });
  assert.equal(store.get("count"), 1);
  release();
  await write;
  assert.equal(store.get("count"), 2);
  assert.equal(area.data.count, 2);
});

test("commitChecked：写入失败保留原值并向调用方抛出", async () => {
  const { area, store } = await createStore({ count: 1 });
  area.writeError = new Error("磁盘已满");
  await assert.rejects(() => store.commitChecked({ count: 2 }), /磁盘已满/);
  assert.equal(store.get("count"), 1);
  assert.equal(area.data.count, 1);
});
