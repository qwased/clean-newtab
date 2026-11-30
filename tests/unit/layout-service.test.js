import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { Store } from "../../src/core/store.js";
import { AppearanceService } from "../../src/features/appearance/appearance-service.js";
import { BackupService } from "../../src/features/backup/backup-service.js";
import { LayoutService } from "../../src/features/layout/layout-service.js";
import { FakeArea } from "./helpers.js";

function createFakeDomEnv(initialStorage = {}) {
  const storageMap = new Map(Object.entries(initialStorage));
  const localStorage = {
    getItem(key) {
      return storageMap.has(key) ? storageMap.get(key) : null;
    },
    setItem(key, value) {
      storageMap.set(key, String(value));
    },
    removeItem(key) {
      storageMap.delete(key);
    }
  };
  const dataset = {};
  const styles = new Map();
  const document = {
    documentElement: {
      dataset,
      style: {
        setProperty(name, value) {
          styles.set(name, value);
        },
        getPropertyValue(name) {
          return styles.get(name) || "";
        }
      }
    }
  };
  return { localStorage, document, dataset, styles, storageMap };
}

function withFakeGlobals(env, fn) {
  const prevDoc = globalThis.document;
  const prevStorage = globalThis.localStorage;
  globalThis.document = env.document;
  globalThis.localStorage = env.localStorage;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (prevDoc === undefined) delete globalThis.document;
      else globalThis.document = prevDoc;
      if (prevStorage === undefined) delete globalThis.localStorage;
      else globalThis.localStorage = prevStorage;
    });
}

async function createLayoutService(initial = {}) {
  const area = new FakeArea(initial);
  const store = new Store(area);
  const service = new LayoutService(store);
  await store.load();
  return { area, store, service };
}

test("LayoutService：加载清洗、默认状态与无 DOM 环境安全运行", async () => {
  const { service } = await createLayoutService({
    layout: {
      modules: {
        clock: { enabled: false, size: { scale: 999 } },
        search: { size: { widthPct: 50 } }
      }
    }
  });
  service.init();
  assert.equal(service.isModuleEnabled("clock"), false);
  assert.equal(service.getModule("clock").size.scale, 150);
  assert.equal(service.getModule("search").size.widthPct, 50);
  assert.equal(service.getModule("search").size.height, 52);
  assert.equal(service.getModule("unknown"), null);
  assert.equal(service.isModuleEnabled("unknown"), false);
  assert.deepEqual(service.getPluginLayout("local.test.widget"), {
    position: { mode: "flow", xPct: 0, yPct: 0 }
  });
  assert.equal(service.getPluginLayout("__proto__"), null);
});

test("LayoutService：更新开关、尺寸、样式、位置并触发 change 与持久化", async () => {
  const { area, service } = await createLayoutService();
  const events = [];
  service.on("change", (payload) => events.push(payload));

  await service.setModuleEnabled("search", false);
  assert.equal(service.isModuleEnabled("search"), false);
  assert.equal(events.at(-1).external, false);

  await service.updateModuleSize("search", { widthPct: 50 });
  assert.deepEqual(service.getModule("search").size, { widthPct: 50, height: 52 });

  await service.updateModuleStyle("clock", { surface: "glass", showSeconds: true });
  assert.deepEqual(service.getModule("clock").style, {
    showDate: true,
    showSeconds: true,
    surface: "glass",
    align: "center",
    radius: "lg"
  });

  await service.setModulePosition("clock", { mode: "free", xPct: -12.346, yPct: 20 });
  assert.deepEqual(service.getModule("clock").position, { mode: "free", xPct: -12.35, yPct: 20 });

  await service.resetModulePosition("clock");
  assert.deepEqual(service.getModule("clock").position, { mode: "flow", xPct: 0, yPct: 0 });

  await service.resetModule("clock");
  assert.equal(service.getModule("clock").style.surface, "none");
  assert.equal(area.data.layout.modules.search.enabled, false);

  await service.resetAll();
  assert.equal(service.isModuleEnabled("search"), true);
});

test("LayoutService：插件位置与宽度管理（含归位清理与保留宽度）", async () => {
  const { service } = await createLayoutService();

  await service.setPluginPosition("local.demo.notes", { mode: "free", xPct: 18.4, yPct: -9.2 });
  assert.deepEqual(service.getPluginLayout("local.demo.notes"), {
    position: { mode: "free", xPct: 18.4, yPct: -9.2 }
  });

  await service.setPluginSize("local.demo.notes", { widthPct: 75 });
  assert.deepEqual(service.getPluginLayout("local.demo.notes"), {
    position: { mode: "free", xPct: 18.4, yPct: -9.2 },
    size: { widthPct: 75 }
  });

  // 归回默认槽位时保留已设置的 widthPct
  await service.resetPluginPosition("local.demo.notes");
  assert.deepEqual(service.getPluginLayout("local.demo.notes"), {
    position: { mode: "flow", xPct: 0, yPct: 0 },
    size: { widthPct: 75 }
  });

  // 清除宽度后回到默认，不再占用 plugins 映射
  await service.setPluginSize("local.demo.notes", null);
  assert.equal("local.demo.notes" in service.getState().plugins, false);

  // 无宽度覆盖的插件归位后直接从 plugins 移除
  await service.setPluginPosition("local.demo.timer", { mode: "free", xPct: 5, yPct: 5 });
  await service.resetPluginPosition("local.demo.timer");
  assert.equal("local.demo.timer" in service.getState().plugins, false);
});

test("LayoutService：多标签页外部变更与 BackupService v1/v2 兼容", async () => {
  const { area, service } = await createLayoutService();
  const events = [];
  service.on("change", (payload) => events.push(payload));

  area.emitExternal({
    layout: {
      modules: { shortcuts: { enabled: false } }
    }
  });
  assert.equal(service.isModuleEnabled("shortcuts"), false);
  assert.equal(events.at(-1).external, true);

  // v1 旧备份不含 layout 字段时跳过，不覆盖当前布局
  const backup = new BackupService([service]);
  const v1Result = await backup.import(JSON.stringify({ version: 1, theme: "dark", shortcuts: [] }));
  assert.equal(v1Result.ok, true);
  assert.equal(service.isModuleEnabled("shortcuts"), false);

  // 导出并导入含 layout 的备份
  const exported = backup.export();
  assert.equal(exported.layout.modules.shortcuts.enabled, false);
  await service.resetAll();
  assert.equal(service.isModuleEnabled("shortcuts"), true);

  const v2Result = await backup.import(JSON.stringify(exported));
  assert.equal(v2Result.ok, true);
  assert.equal(service.isModuleEnabled("shortcuts"), false);

  await backup.reset();
  assert.equal(service.isModuleEnabled("shortcuts"), true);
});

test("首屏防闪现提示：LayoutService、AppearanceService 与 boot.js 互不覆盖并正确设置 dataset", async () => {
  const env = createFakeDomEnv({
    "newtab:appearance": JSON.stringify({ theme: "dark", glass: 0.55 })
  });

  await withFakeGlobals(env, async () => {
    const area = new FakeArea();
    const store = new Store(area);
    const appearance = new AppearanceService(store);
    const layout = new LayoutService(store);
    await store.load();

    layout.init();
    assert.deepEqual(JSON.parse(env.localStorage.getItem("newtab:appearance")), {
      theme: "dark",
      glass: 0.55,
      hiddenModules: []
    });

    await layout.setModuleEnabled("clock", false);
    await layout.setModuleEnabled("shortcuts", false);
    assert.equal(env.dataset.hideClock, "1");
    assert.equal(env.dataset.hideSearch, undefined);
    assert.equal(env.dataset.hideShortcuts, "1");
    assert.deepEqual(JSON.parse(env.localStorage.getItem("newtab:appearance")), {
      theme: "dark",
      glass: 0.55,
      hiddenModules: ["clock", "shortcuts"]
    });

    // AppearanceService.#apply() 必须保留 hiddenModules
    appearance.init();
    appearance.setTheme("light");
    appearance.setOpacity(60);
    assert.deepEqual(JSON.parse(env.localStorage.getItem("newtab:appearance")), {
      theme: "light",
      glass: 0.6,
      hiddenModules: ["clock", "shortcuts"]
    });

    // 切回启用后删除对应 dataset 属性
    await layout.setModuleEnabled("clock", true);
    assert.equal(env.dataset.hideClock, undefined);
    assert.equal(env.dataset.hideShortcuts, "1");
  });

  // 模拟冷启动执行 src/boot.js：校验 hiddenModules 并忽略非法/原型污染项
  const bootCode = readFileSync(new URL("../../src/boot.js", import.meta.url), "utf8");
  const coldEnv = createFakeDomEnv({
    "newtab:appearance": JSON.stringify({
      theme: "dark",
      glass: 0.65,
      hiddenModules: ["clock", "search", "toString", "__proto__", "unknown"]
    })
  });
  vm.runInNewContext(bootCode, {
    localStorage: coldEnv.localStorage,
    document: coldEnv.document
  });
  assert.equal(coldEnv.dataset.theme, "dark");
  assert.equal(coldEnv.styles.get("--glass"), "0.65");
  assert.equal(coldEnv.dataset.hideClock, "1");
  assert.equal(coldEnv.dataset.hideSearch, "1");
  assert.equal(coldEnv.dataset.hideShortcuts, undefined);
  assert.equal(Object.hasOwn(coldEnv.dataset, "toString"), false);
  assert.equal(Object.hasOwn(coldEnv.dataset, "__proto__"), false);
});

test("LayoutService：尺寸实时预览不落盘、导出不受影响且提交或外部变更后自动清理", async () => {
  const { area, service } = await createLayoutService();
  const events = [];
  service.on("change", (payload) => events.push(payload));

  service.previewModuleSize("clock", { scale: 135 });
  assert.equal(service.getModule("clock").size.scale, 135);
  assert.equal(area.data.layout, undefined, "预览期间不应写入存储");
  assert.equal(service.exportData().layout.modules.clock.size.scale, 100, "导出必须使用已持久化配置");
  assert.equal(events.at(-1).state.modules.clock.size.scale, 135);

  // 预览回到原值并提交时，应清除预览并发出 change
  await service.updateModuleSize("clock", { scale: 100 });
  assert.equal(service.getModule("clock").size.scale, 100);
  assert.equal(events.at(-1).state.modules.clock.size.scale, 100);

  // 另一侧预览后收到外部写入，预览应被外部状态取代
  service.previewModuleSize("search", { widthPct: 60 });
  assert.equal(service.getModule("search").size.widthPct, 60);
  area.emitExternal({ layout: { modules: { search: { size: { widthPct: 80 } } } } });
  assert.equal(service.getModule("search").size.widthPct, 80);

  // clearPreview 可主动撤销预览
  service.previewModuleSize("shortcuts", { tileSize: 72 });
  assert.equal(service.getModule("shortcuts").size.tileSize, 72);
  service.clearPreview("shortcuts");
  assert.equal(service.getModule("shortcuts").size.tileSize, 60);
});
