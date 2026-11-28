import assert from "node:assert/strict";
import { test } from "node:test";
import { BackupService } from "../../src/features/backup/backup-service.js";

/** 假参与者：记录被调用的情况 */
function participant(name, { exported = {}, validate } = {}) {
  const calls = [];
  return {
    calls,
    exportData: () => exported,
    importData: async (data) => {
      calls.push(["import", data]);
    },
    reset: async () => {
      calls.push(["reset"]);
    },
    ...(validate ? { validateImport: validate } : {}),
    name
  };
}

test("export：带上格式信息，并合并所有参与者的字段", () => {
  const backup = new BackupService([
    participant("a", { exported: { theme: "dark" } }),
    participant("b", { exported: { shortcuts: [1, 2] } })
  ]);
  const payload = backup.export();
  assert.equal(payload.version, 1);
  assert.equal(payload.appName, "clean-newtab");
  assert.ok(!Number.isNaN(Date.parse(payload.exportedAt)));
  assert.equal(payload.theme, "dark");
  assert.deepEqual(payload.shortcuts, [1, 2]);
  assert.doesNotThrow(() => JSON.stringify(payload));
});

test("import：把解析后的数据按顺序交给每个参与者", async () => {
  const order = [];
  const a = participant("a");
  const b = participant("b");
  a.importData = async () => order.push("a");
  b.importData = async () => order.push("b");
  const result = await new BackupService([a, b]).import('{"theme":"dark"}');
  assert.deepEqual(result, { ok: true, data: { theme: "dark" } });
  assert.deepEqual(order, ["a", "b"]);
});

test("import：不是 JSON、不是对象时报错，且不触碰任何参与者", async () => {
  const a = participant("a");
  const backup = new BackupService([a]);
  assert.match((await backup.import("不是 json")).error, /JSON/);
  for (const text of ["null", "[1,2]", '"字符串"', "42"]) {
    const result = await backup.import(text);
    assert.equal(result.ok, false, text);
    assert.match(result.error, /格式无效/);
  }
  assert.deepEqual(a.calls, []);
});

test("import：任何一个参与者校验失败，整个导入都不会开始", async () => {
  const first = participant("first");
  const picky = participant("picky", { validate: (data) => (data.shortcuts ? null : "缺少快捷方式") });
  const backup = new BackupService([first, picky]);

  const rejected = await backup.import('{"theme":"dark"}');
  assert.deepEqual(rejected, { ok: false, error: "缺少快捷方式" });
  assert.deepEqual(first.calls, [], "排在前面的参与者也不应被导入");
  assert.deepEqual(picky.calls, []);
});

test("import：校验通过后全部参与者都收到数据", async () => {
  const first = participant("first");
  const picky = participant("picky", { validate: () => null });
  const result = await new BackupService([first, picky]).import('{"shortcuts":[{"id":"1"}]}');
  assert.equal(result.ok, true);
  assert.equal(first.calls.length, 1);
  assert.equal(picky.calls.length, 1);
  assert.deepEqual(first.calls[0][1], { shortcuts: [{ id: "1" }] });
});

test("reset：所有参与者恢复默认", async () => {
  const a = participant("a");
  const b = participant("b");
  await new BackupService([a, b]).reset();
  assert.deepEqual(a.calls, [["reset"]]);
  assert.deepEqual(b.calls, [["reset"]]);
});

test("导出的内容可以原样导回", async () => {
  const a = participant("a", { exported: { theme: "light", glassOpacity: 55 } });
  const backup = new BackupService([a]);
  const result = await backup.import(JSON.stringify(backup.export()));
  assert.equal(result.ok, true);
  assert.equal(a.calls[0][1].theme, "light");
  assert.equal(a.calls[0][1].glassOpacity, 55);
});
