export const LAYOUT_VERSION = 1;
export const LAYOUT_MODULES = Object.freeze(["clock", "search", "shortcuts"]);

const PLUGIN_ID_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const MAX_PLUGIN_ENTRIES = 100;

const POSITION_MODES = new Set(["flow", "free"]);
const CLOCK_SURFACES = new Set(["none", "glass", "solid"]);
const CLOCK_ALIGNS = new Set(["center", "left", "right"]);
const CLOCK_RADII = new Set(["sm", "md", "lg"]);
const PANEL_SURFACES = new Set(["glass", "solid"]);
const PANEL_RADII = new Set(["sm", "md", "lg", "full"]);
const SEARCH_SHADOWS = new Set(["none", "sm", "md"]);
const SHORTCUTS_ALIGNS = new Set(["center", "start"]);

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function toFiniteNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  if (typeof value === "string" && value.trim() !== "") {
    const num = Number(value);
    return Number.isFinite(num) ? num : NaN;
  }
  return NaN;
}

function clampInt(value, min, max, fallback) {
  const num = toFiniteNumber(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function clampPercent(value, min, max, fallback) {
  const num = toFiniteNumber(value);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.min(max, Math.max(min, num));
  const rounded = Math.round(clamped * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function pickEnum(value, allowed, fallback) {
  return typeof value === "string" && allowed.has(value) ? value : fallback;
}

function pickBool(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

/** 校验插件 ID 格式并防御原型污染键。 */
export function isValidPluginId(id) {
  return typeof id === "string"
    && id.length <= 128
    && !FORBIDDEN_KEYS.has(id)
    && PLUGIN_ID_PATTERN.test(id);
}

/** 生成默认布局配置（每次返回全新对象，避免共享引用被修改）。 */
export function createDefaultLayout() {
  return {
    version: LAYOUT_VERSION,
    modules: {
      clock: {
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
      },
      search: {
        enabled: true,
        size: { widthPct: 100, height: 52 },
        style: {
          surface: "glass",
          radius: "lg",
          shadow: "sm",
          border: true
        },
        position: { mode: "flow", xPct: 0, yPct: 0 }
      },
      shortcuts: {
        enabled: true,
        size: { widthPct: 100, tileSize: 60 },
        style: {
          surface: "glass",
          radius: "lg",
          showNames: true,
          align: "center"
        },
        position: { mode: "flow", xPct: 0, yPct: 0 }
      }
    },
    plugins: {}
  };
}

/** 清洗定位配置，夹取偏移百分比并保留两位小数。 */
export function sanitizePosition(raw) {
  if (!isPlainObject(raw)) return { mode: "flow", xPct: 0, yPct: 0 };
  return {
    mode: pickEnum(raw.mode, POSITION_MODES, "flow"),
    xPct: clampPercent(raw.xPct, -48, 48, 0),
    yPct: clampPercent(raw.yPct, -45, 45, 0)
  };
}

/** 按模块类型夹取尺寸参数并取整。 */
export function clampModuleSize(moduleId, size) {
  const input = isPlainObject(size) ? size : {};
  if (moduleId === "clock") {
    return {
      scale: clampInt(input.scale, 50, 150, 100)
    };
  }
  if (moduleId === "search") {
    return {
      widthPct: clampInt(input.widthPct, 40, 150, 100),
      height: clampInt(input.height, 40, 68, 52)
    };
  }
  if (moduleId === "shortcuts") {
    return {
      widthPct: clampInt(input.widthPct, 40, 140, 100),
      tileSize: clampInt(input.tileSize, 44, 84, 60)
    };
  }
  return {};
}

function sanitizeClockModule(raw) {
  const input = isPlainObject(raw) ? raw : {};
  const style = isPlainObject(input.style) ? input.style : {};
  return {
    enabled: pickBool(input.enabled, true),
    size: clampModuleSize("clock", input.size),
    style: {
      showDate: pickBool(style.showDate, true),
      showSeconds: pickBool(style.showSeconds, false),
      surface: pickEnum(style.surface, CLOCK_SURFACES, "none"),
      align: pickEnum(style.align, CLOCK_ALIGNS, "center"),
      radius: pickEnum(style.radius, CLOCK_RADII, "lg")
    },
    position: sanitizePosition(input.position)
  };
}

function sanitizeSearchModule(raw) {
  const input = isPlainObject(raw) ? raw : {};
  const style = isPlainObject(input.style) ? input.style : {};
  return {
    enabled: pickBool(input.enabled, true),
    size: clampModuleSize("search", input.size),
    style: {
      surface: pickEnum(style.surface, PANEL_SURFACES, "glass"),
      radius: pickEnum(style.radius, PANEL_RADII, "lg"),
      shadow: pickEnum(style.shadow, SEARCH_SHADOWS, "sm"),
      border: pickBool(style.border, true)
    },
    position: sanitizePosition(input.position)
  };
}

function sanitizeShortcutsModule(raw) {
  const input = isPlainObject(raw) ? raw : {};
  const style = isPlainObject(input.style) ? input.style : {};
  return {
    enabled: pickBool(input.enabled, true),
    size: clampModuleSize("shortcuts", input.size),
    style: {
      surface: pickEnum(style.surface, PANEL_SURFACES, "glass"),
      radius: pickEnum(style.radius, PANEL_RADII, "lg"),
      showNames: pickBool(style.showNames, true),
      align: pickEnum(style.align, SHORTCUTS_ALIGNS, "center")
    },
    position: sanitizePosition(input.position)
  };
}

function sanitizePluginsMap(rawPlugins) {
  const plugins = {};
  if (!isPlainObject(rawPlugins)) return plugins;
  let count = 0;
  for (const [id, entry] of Object.entries(rawPlugins)) {
    if (count >= MAX_PLUGIN_ENTRIES) break;
    if (FORBIDDEN_KEYS.has(id) || !isValidPluginId(id) || !isPlainObject(entry)) continue;
    const sanitized = {
      position: sanitizePosition(entry.position)
    };
    if (isPlainObject(entry.size) && entry.size.widthPct !== undefined) {
      const widthPct = toFiniteNumber(entry.size.widthPct);
      if (Number.isFinite(widthPct)) {
        sanitized.size = { widthPct: clampInt(widthPct, 40, 140, 100) };
      }
    }
    Object.defineProperty(plugins, id, {
      value: sanitized,
      enumerable: true,
      writable: true,
      configurable: true
    });
    count += 1;
  }
  return plugins;
}

/** 清洗完整的布局状态对象，未知字段与脏数据都会被纠正为安全默认值。 */
export function sanitizeLayout(raw) {
  if (!isPlainObject(raw)) return createDefaultLayout();
  const rawModules = isPlainObject(raw.modules) ? raw.modules : {};
  return {
    version: LAYOUT_VERSION,
    modules: {
      clock: sanitizeClockModule(Object.hasOwn(rawModules, "clock") ? rawModules.clock : undefined),
      search: sanitizeSearchModule(Object.hasOwn(rawModules, "search") ? rawModules.search : undefined),
      shortcuts: sanitizeShortcutsModule(Object.hasOwn(rawModules, "shortcuts") ? rawModules.shortcuts : undefined)
    },
    plugins: sanitizePluginsMap(Object.hasOwn(raw, "plugins") ? raw.plugins : undefined)
  };
}

/** 提取被禁用的内置模块 ID 列表，供首屏防闪烁提示使用。 */
export function extractHiddenModules(layout) {
  if (!isPlainObject(layout) || !isPlainObject(layout.modules)) return [];
  return LAYOUT_MODULES.filter((id) => (
    Object.hasOwn(layout.modules, id)
    && isPlainObject(layout.modules[id])
    && layout.modules[id].enabled === false
  ));
}
