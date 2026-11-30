import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LAYOUT_MODULES,
  clampModuleSize,
  createDefaultLayout,
  extractHiddenModules,
  isValidPluginId,
  sanitizeLayout,
  sanitizePosition
} from "../../src/features/layout/layout-model.js";

test("LAYOUT_MODULES 与 createDefaultLayout：结构与默认值符合契约", () => {
  assert.deepEqual(LAYOUT_MODULES, ["clock", "search", "shortcuts"]);
  const a = createDefaultLayout();
  const b = createDefaultLayout();
  assert.notEqual(a, b);
  assert.notEqual(a.modules, b.modules);
  assert.equal(a.version, 1);

  assert.deepEqual(a.modules.clock, {
    enabled: true,
    size: { scale: 100 },
    style: {
      showDate: true,
      showSeconds: false,
      surface: "none",
      align: "center",
      radius: "lg"
    },
    position: { mode: "flow", xPct: 0, yPct: 0 }
  });
  assert.deepEqual(a.modules.search, {
    enabled: true,
    size: { widthPct: 100, height: 52 },
    style: {
      surface: "glass",
      radius: "lg",
      shadow: "sm",
      border: true
    },
    position: { mode: "flow", xPct: 0, yPct: 0 }
  });
  assert.deepEqual(a.modules.shortcuts, {
    enabled: true,
    size: { widthPct: 100, tileSize: 60 },
    style: {
      surface: "glass",
      radius: "lg",
      showNames: true,
      align: "center"
    },
    position: { mode: "flow", xPct: 0, yPct: 0 }
  });
  assert.deepEqual(a.plugins, {});
});

test("isValidPluginId：接受合法反向域名，拒绝非法格式和原型污染键", () => {
  assert.equal(isValidPluginId("local.demo.widget"), true);
  assert.equal(isValidPluginId("com.example-1.quick-note"), true);

  for (const bad of [
    "",
    "single",
    "123.demo.app",
    "Local.Demo.App",
    "local.demo.",
    ".local.demo",
    "local..demo",
    "local.demo/app",
    "__proto__",
    "prototype",
    "constructor",
    null,
    undefined,
    123,
    `local.${"a".repeat(125)}`
  ]) {
    assert.equal(isValidPluginId(bad), false, `应拒绝 ${String(bad)}`);
  }
});

test("sanitizePosition：夹取偏移范围、保留两位小数并纠正脏数据", () => {
  assert.deepEqual(sanitizePosition(null), { mode: "flow", xPct: 0, yPct: 0 });
  assert.deepEqual(sanitizePosition("bad"), { mode: "flow", xPct: 0, yPct: 0 });
  assert.deepEqual(
    sanitizePosition({ mode: "free", xPct: 12.345, yPct: -20.129 }),
    { mode: "free", xPct: 12.35, yPct: -20.13 }
  );
  assert.deepEqual(
    sanitizePosition({ mode: "other", xPct: 99, yPct: -99 }),
    { mode: "flow", xPct: 48, yPct: -45 }
  );
  assert.deepEqual(
    sanitizePosition({ mode: "free", xPct: "", yPct: null }),
    { mode: "free", xPct: 0, yPct: 0 }
  );
  const negZero = sanitizePosition({ mode: "free", xPct: -0.001, yPct: NaN });
  assert.equal(Object.is(negZero.xPct, -0), false);
  assert.equal(negZero.xPct, 0);
  assert.equal(negZero.yPct, 0);
});

test("clampModuleSize：按模块夹取边界并取整", () => {
  assert.deepEqual(clampModuleSize("clock", { scale: 20 }), { scale: 50 });
  assert.deepEqual(clampModuleSize("clock", { scale: 200 }), { scale: 150 });
  assert.deepEqual(clampModuleSize("clock", { scale: 87.6 }), { scale: 88 });
  assert.deepEqual(clampModuleSize("clock", { scale: "" }), { scale: 100 });

  assert.deepEqual(clampModuleSize("search", { widthPct: 10, height: 100 }), { widthPct: 40, height: 68 });
  assert.deepEqual(clampModuleSize("search", { widthPct: 200, height: 20 }), { widthPct: 150, height: 40 });
  assert.deepEqual(clampModuleSize("search", null), { widthPct: 100, height: 52 });

  assert.deepEqual(clampModuleSize("shortcuts", { widthPct: 10, tileSize: 20 }), { widthPct: 40, tileSize: 44 });
  assert.deepEqual(clampModuleSize("shortcuts", { widthPct: 200, tileSize: 120 }), { widthPct: 140, tileSize: 84 });
  assert.deepEqual(clampModuleSize("shortcuts", undefined), { widthPct: 100, tileSize: 60 });

  assert.deepEqual(clampModuleSize("unknown", { widthPct: 50 }), {});
});

test("sanitizeLayout：保留合法定制配置并纠正非法枚举和类型", () => {
  const sanitized = sanitizeLayout({
    version: 99,
    modules: {
      clock: {
        enabled: false,
        size: { scale: 125 },
        style: { showDate: false, showSeconds: true, surface: "glass", align: "left", radius: "sm" },
        position: { mode: "free", xPct: -15.5, yPct: 10.256 }
      },
      search: {
        enabled: "false",
        size: { widthPct: 50, height: 44 },
        style: { surface: "invalid", radius: "full", shadow: "md", border: false },
        position: { mode: "free", xPct: 5, yPct: -5 }
      },
      shortcuts: {
        enabled: true,
        size: { widthPct: 80, tileSize: 72 },
        style: { surface: "solid", radius: "md", showNames: false, align: "start" },
        position: { mode: "flow", xPct: 0, yPct: 0 }
      }
    },
    plugins: {
      "local.demo.notes": {
        position: { mode: "free", xPct: 20, yPct: 15 },
        size: { widthPct: 60 }
      },
      "local.demo.clock": {
        position: { mode: "flow", xPct: 0, yPct: 0 },
        size: { widthPct: "bad" }
      },
      "invalid-id": {
        position: { mode: "free", xPct: 10, yPct: 10 }
      }
    }
  });

  assert.equal(sanitized.version, 1);
  assert.deepEqual(sanitized.modules.clock, {
    enabled: false,
    size: { scale: 125 },
    style: { showDate: false, showSeconds: true, surface: "glass", align: "left", radius: "sm" },
    position: { mode: "free", xPct: -15.5, yPct: 10.26 }
  });
  // enabled 非布尔值回退 true，非法 surface 回退 "glass"
  assert.equal(sanitized.modules.search.enabled, true);
  assert.equal(sanitized.modules.search.style.surface, "glass");
  assert.equal(sanitized.modules.search.style.radius, "full");
  assert.equal(sanitized.modules.search.style.shadow, "md");
  assert.equal(sanitized.modules.search.style.border, false);
  assert.deepEqual(sanitized.modules.search.size, { widthPct: 50, height: 44 });

  assert.deepEqual(sanitized.plugins, {
    "local.demo.notes": {
      position: { mode: "free", xPct: 20, yPct: 15 },
      size: { widthPct: 60 }
    },
    "local.demo.clock": {
      position: { mode: "flow", xPct: 0, yPct: 0 }
    }
  });
});

test("sanitizeLayout：防御原型污染键并限制插件数量上限为 100", () => {
  const maliciousJson = `{
    "modules": { "__proto__": { "polluted": true } },
    "plugins": {
      "__proto__": { "position": { "mode": "free", "xPct": 10, "yPct": 10 } },
      "constructor": { "position": { "mode": "free", "xPct": 10, "yPct": 10 } },
      "prototype": { "position": { "mode": "free", "xPct": 10, "yPct": 10 } },
      "local.valid.one": { "position": { "mode": "free", "xPct": 12, "yPct": -6 } }
    }
  }`;
  const parsed = JSON.parse(maliciousJson);
  const clean = sanitizeLayout(parsed);
  assert.equal(({}).polluted, undefined);
  assert.deepEqual(Object.keys(clean.plugins), ["local.valid.one"]);

  const many = {};
  for (let i = 0; i < 120; i++) {
    many[`local.pkg.p${i}`] = { position: { mode: "free", xPct: 1, yPct: 1 } };
  }
  const limited = sanitizeLayout({ plugins: many });
  assert.equal(Object.keys(limited.plugins).length, 100);
});

test("extractHiddenModules：按固定顺序提取被禁用的内置模块", () => {
  assert.deepEqual(extractHiddenModules(null), []);
  assert.deepEqual(extractHiddenModules(createDefaultLayout()), []);

  const layout = createDefaultLayout();
  layout.modules.shortcuts.enabled = false;
  layout.modules.clock.enabled = false;
  assert.deepEqual(extractHiddenModules(layout), ["clock", "shortcuts"]);
});
