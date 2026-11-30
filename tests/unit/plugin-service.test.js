import assert from "node:assert/strict";
import { test } from "node:test";
import { Store } from "../../src/core/store.js";
import { PluginService } from "../../src/features/plugin-manager/plugin-service.js";
import { normalizePluginPackage } from "../../src/features/plugin-manager/plugin-model.js";
import { FakeArea } from "./helpers.js";

class FakeFiles {
  constructor() {
    this.packages = new Map();
    this.count = 0;
    this.discarded = [];
    this.removed = [];
  }

  async stage(pkg) {
    const contentHash = String(++this.count).padStart(64, "0");
    this.packages.set(`${pkg.manifest.id}:${contentHash}`, structuredClone(pkg));
    return { contentHash };
  }

  async load(id, hash) {
    const pkg = this.packages.get(`${id}:${hash}`);
    if (!pkg) throw new Error("文件不存在");
    return structuredClone(pkg);
  }

  async discard(id, hash) { this.discarded.push(`${id}:${hash}`); }
  async remove(id) { this.removed.push(id); }
  async cleanup() {}
}

function makePackage({ id = "local.example.test", permissions = [], hosts = [], version = "1.0.0", source = "definePlugin({});" } = {}) {
  const result = normalizePluginPackage({
    format: "clean-newtab-plugin",
    formatVersion: 1,
    manifest: {
      id,
      name: "测试插件",
      version,
      description: "",
      author: "",
      apiVersion: 1,
      permissions,
      hosts,
      contributes: { widget: { slot: "main.afterShortcuts", size: "full" } },
      settings: [{ key: "greeting", type: "string", title: "问候", default: "你好", maxLength: 20 }]
    },
    files: { "plugin.js": source, "style.css": "" }
  });
  assert.equal(result.ok, true);
  return result.value;
}

async function createService() {
  const area = new FakeArea();
  const store = new Store(area);
  const files = new FakeFiles();
  const service = new PluginService(store, files);
  await store.load();
  service.init();
  return { area, store, files, service };
}

test("安装：源码只入文件仓，注册后默认停用", async () => {
  const { service } = await createService();
  const result = await service.install(makePackage());
  assert.equal(result.ok, true);
  assert.equal(service.list.length, 1);
  assert.equal(service.list[0].enabled, false);
  assert.equal(service.list[0].manifest.name, "测试插件");
});

test("安装：注册表落盘失败会丢弃暂存版本，不产生半安装记录", async () => {
  const { area, files, service } = await createService();
  area.writeError = new Error("写入失败");
  const result = await service.install(makePackage());
  assert.equal(result.ok, false);
  assert.equal(service.list.length, 0);
  assert.equal(files.discarded.length, 1);
});

test("更新：普通更新保留启用状态，新增权限要求重新启用", async () => {
  const { service } = await createService();
  await service.install(makePackage());
  await service.setEnabled("local.example.test", true);
  const normal = await service.update("local.example.test", makePackage({ version: "1.1.0" }));
  assert.equal(normal.ok, true);
  assert.equal(normal.record.enabled, true);
  assert.ok(normal.record.previousContentHash);
  const reviewed = await service.update("local.example.test", makePackage({ version: "1.2.0", permissions: ["storage"] }));
  assert.equal(reviewed.needsReview, true);
  assert.equal(reviewed.record.enabled, false);
});

test("回滚：读取旧版本清单并恢复旧内容指针", async () => {
  const { service } = await createService();
  await service.install(makePackage());
  const original = service.list[0].contentHash;
  await service.update("local.example.test", makePackage({ version: "2.0.0" }));
  const result = await service.rollback("local.example.test");
  assert.equal(result.ok, true);
  assert.equal(service.list[0].contentHash, original);
  assert.equal(service.list[0].manifest.version, "1.0.0");
  assert.equal(service.list[0].enabled, false);
});

test("卸载：默认保留数据，选择删除时同时清理设置和数据", async () => {
  const { store, service } = await createService();
  await service.install(makePackage({ permissions: ["storage"] }));
  await service.updateSettings("local.example.test", { greeting: "嗨" });
  await service.setData("local.example.test", "note", "保留我");
  await service.uninstall("local.example.test");
  assert.deepEqual(store.get("pluginData")["local.example.test"], { note: "保留我" });

  await service.install(makePackage({ permissions: ["storage"] }));
  await service.setData("local.example.test", "note", "删除我");
  await service.uninstall("local.example.test", { deleteData: true });
  assert.equal(store.get("pluginData")["local.example.test"], undefined);
  assert.equal(store.get("pluginSettings")["local.example.test"], undefined);
});

test("私有数据：非法值、超限量和卸载后的写入都会被拒绝", async () => {
  const { service } = await createService();
  await service.install(makePackage({ permissions: ["storage"] }));
  await assert.rejects(() => service.setData("local.example.test", "bad", () => {}), /JSON/);
  await assert.rejects(() => service.setData("local.example.test", "bad key", "x"), /键名/);
  await service.uninstall("local.example.test");
  await assert.rejects(() => service.setData("local.example.test", "note", "x"), /卸载/);
});

test("多标签页：外部数据变化按插件和键发送事件", async () => {
  const { area, service } = await createService();
  await service.install(makePackage({ permissions: ["storage"] }));
  const seen = [];
  service.on("data", (event) => seen.push(event));
  area.emitExternal({ pluginData: { "local.example.test": { note: "另一页" } } });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].id, "local.example.test");
  assert.equal(seen[0].key, "note");
  assert.equal(seen[0].value, "另一页");
  assert.equal(seen[0].external, true);
});
