import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_SHORTCUTS,
  NAME_MAX,
  STORED_NAME_MAX,
  URL_MAX,
  createShortcutId,
  reorderByIds,
  restoreRemoved,
  sanitizeShortcuts,
  validateShortcutInput
} from "../../src/features/shortcuts/shortcut-model.js";

const list = () => [
  { id: "a", name: "A", url: "https://a.com" },
  { id: "b", name: "B", url: "https://b.com" },
  { id: "c", name: "C", url: "https://c.com" },
  { id: "d", name: "D", url: "https://d.com" }
];

/** 模拟 ShortcutService.remove()：返回删除后的列表与删除记录 */
function remove(items, id) {
  const index = items.findIndex((item) => item.id === id);
  const record = { item: items[index], anchorId: index > 0 ? items[index - 1].id : null, index };
  return [items.filter((item) => item.id !== id), record];
}

test("默认快捷方式本身是干净的数据", () => {
  assert.deepEqual(sanitizeShortcuts(DEFAULT_SHORTCUTS), DEFAULT_SHORTCUTS.map((item) => ({ ...item })));
});

test("createShortcutId：避开已占用的 id", () => {
  const first = createShortcutId([]);
  assert.notEqual(createShortcutId([first]), first);
});

test("sanitizeShortcuts：过滤脏条目并补全协议头", () => {
  const result = sanitizeShortcuts([
    { id: "1", name: " GitHub ", url: "github.com" },
    null,
    42,
    { id: "2", name: "", url: "https://a.com" },
    { id: "3", name: "没有网址", url: "" },
    { id: "4", name: "本地", url: "localhost:3000" }
  ]);
  assert.deepEqual(result, [
    { id: "1", name: "GitHub", url: "https://github.com" },
    { id: "4", name: "本地", url: "http://localhost:3000" }
  ]);
  assert.deepEqual(sanitizeShortcuts({ not: "array" }), []);
});

test("sanitizeShortcuts：修复重复与缺失的 id，丢弃多余字段", () => {
  const result = sanitizeShortcuts([
    { id: "x", name: "一", url: "a.com", extra: "丢弃" },
    { id: "x", name: "二", url: "b.com" },
    { name: "三", url: "c.com" }
  ]);
  assert.equal(result[0].id, "x");
  assert.equal(new Set(result.map((item) => item.id)).size, 3);
  assert.deepEqual(Object.keys(result[0]), ["id", "name", "url"]);
});

test("sanitizeShortcuts：过长的名称被截断", () => {
  const [item] = sanitizeShortcuts([{ id: "1", name: "长".repeat(500), url: "a.com" }]);
  assert.equal(Array.from(item.name).length, STORED_NAME_MAX);
});

test("validateShortcutInput：规范化网址并整理名称", () => {
  assert.deepEqual(validateShortcutInput({ name: "  我的  站点 ", url: " example.com/path " }), {
    ok: true,
    value: { name: "我的 站点", url: "https://example.com/path" }
  });
});

test("validateShortcutInput：名称留空时用网址当名称", () => {
  const result = validateShortcutInput({ name: "   ", url: "example.com" });
  assert.equal(result.ok, true);
  assert.equal(result.value.name, "https://example.com");

  const long = validateShortcutInput({ name: "", url: `example.com/${"a".repeat(100)}` });
  assert.equal(Array.from(long.value.name).length, NAME_MAX);
});

test("validateShortcutInput：网址为空、无效、过长都会报错", () => {
  assert.match(validateShortcutInput({ name: "x", url: "" }).error, /请填写/);
  assert.match(validateShortcutInput({ name: "x", url: "https://" }).error, /格式不正确/);
  assert.match(validateShortcutInput({ name: "x", url: "a b c" }).error, /格式不正确/);
  assert.match(validateShortcutInput({ name: "x", url: `a.com/${"p".repeat(URL_MAX)}` }).error, /过长/);
});

test("restoreRemoved：恢复单个删除，回到原位", () => {
  const [after, record] = remove(list(), "b");
  assert.deepEqual(restoreRemoved(after, [record]).map((item) => item.id), ["a", "b", "c", "d"]);
});

test("restoreRemoved：恢复列表第一个", () => {
  const [after, record] = remove(list(), "a");
  assert.deepEqual(restoreRemoved(after, [record]).map((item) => item.id), ["a", "b", "c", "d"]);
});

test("restoreRemoved：连续删除相邻的多个，整批恢复后顺序不变", () => {
  let items = list();
  const records = [];
  for (const id of ["b", "c", "a"]) {
    let record;
    [items, record] = remove(items, id);
    records.push(record);
  }
  assert.deepEqual(items.map((item) => item.id), ["d"]);
  assert.deepEqual(restoreRemoved(items, records).map((item) => item.id), ["a", "b", "c", "d"]);
});

test("restoreRemoved：全部删光再恢复", () => {
  let items = list();
  const records = [];
  for (const id of ["d", "a", "c", "b"]) {
    let record;
    [items, record] = remove(items, id);
    records.push(record);
  }
  assert.deepEqual(restoreRemoved(items, records).map((item) => item.id), ["a", "b", "c", "d"]);
});

test("restoreRemoved：不修改传入的数组，也不会插入重复条目", () => {
  const [after, record] = remove(list(), "c");
  const snapshot = structuredClone(after);
  const restored = restoreRemoved(after, [record]);
  assert.deepEqual(after, snapshot);
  assert.equal(restoreRemoved(restored, [record]).length, 4);
});

test("reorderByIds：按给定顺序重排", () => {
  assert.deepEqual(reorderByIds(list(), ["d", "c", "b", "a"]).map((item) => item.id), ["d", "c", "b", "a"]);
});

test("reorderByIds：顺序没变返回 null", () => {
  assert.equal(reorderByIds(list(), ["a", "b", "c", "d"]), null);
});

test("reorderByIds：没提到的条目排在后面，未知 id 被忽略，数据不会丢", () => {
  const result = reorderByIds(list(), ["c", "ghost", "a"]);
  assert.deepEqual(result.map((item) => item.id), ["c", "a", "b", "d"]);
});
