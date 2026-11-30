import { Emitter } from "../../core/emitter.js";

export const THEMES = ["auto", "light", "dark"];
export const THEME_LABELS = { auto: "跟随系统", light: "浅色", dark: "深色" };
export const DEFAULT_THEME = "auto";

/** 界面不透明度（百分比）：控制搜索栏、按钮、图标底等「玻璃」表面 */
export const OPACITY_MIN = 20;
export const OPACITY_MAX = 80;
export const OPACITY_DEFAULT = 70;

/** 与 src/boot.js 约定的首屏提示键：让下次打开时在首帧就用上正确的主题 */
const BOOT_HINT_KEY = "newtab:appearance";

export function sanitizeTheme(value) {
  return THEMES.includes(value) ? value : DEFAULT_THEME;
}

export function sanitizeOpacity(value) {
  // null / 空串会被 Number() 当成 0，这里一并视为「未设置」
  const num = value === null || value === "" ? NaN : Number(value);
  if (!Number.isFinite(num)) return OPACITY_DEFAULT;
  return Math.min(OPACITY_MAX, Math.max(OPACITY_MIN, Math.round(num)));
}

/**
 * 外观服务：主题 + 界面不透明度。
 * 负责持久化，并把结果反映到 <html> 上（data-theme 与 --glass），其余全部交给 CSS。
 *
 * 事件：change -> { theme, opacity }
 */
export class AppearanceService extends Emitter {
  #store;
  #previewOpacity = null;

  constructor(store) {
    super();
    this.#store = store;
    store.define("theme", { fallback: DEFAULT_THEME, sanitize: sanitizeTheme });
    store.define("glassOpacity", { fallback: OPACITY_DEFAULT, sanitize: sanitizeOpacity });
    store.onExternalChange("theme", () => this.#apply());
    store.onExternalChange("glassOpacity", () => this.#apply());
  }

  init() {
    this.#apply();
  }

  get theme() {
    return this.#store.get("theme");
  }

  get opacity() {
    return this.#previewOpacity ?? this.#store.get("glassOpacity");
  }

  setTheme(theme) {
    const next = sanitizeTheme(theme);
    if (next === this.theme) return;
    this.#store.set("theme", next);
    this.#apply();
  }

  /** 拖动滑杆时的实时预览：只改界面，不写存储 */
  previewOpacity(value) {
    this.#previewOpacity = sanitizeOpacity(value);
    this.#apply({ persistHint: false });
  }

  /** 松手后提交 */
  setOpacity(value) {
    this.#previewOpacity = null;
    this.#store.set("glassOpacity", sanitizeOpacity(value));
    this.#apply();
  }

  // ---------- 备份参与者（见 features/backup/backup-service.js） ----------

  exportData() {
    return { theme: this.theme, glassOpacity: this.#store.get("glassOpacity") };
  }

  async importData(data) {
    const patch = {};
    if (THEMES.includes(data.theme)) patch.theme = data.theme;
    if (data.glassOpacity !== undefined) patch.glassOpacity = sanitizeOpacity(data.glassOpacity);
    this.#previewOpacity = null;
    const write = this.#store.patch(patch);
    this.#apply();
    await write;
  }

  async reset() {
    await this.importData({ theme: DEFAULT_THEME, glassOpacity: OPACITY_DEFAULT });
  }

  #apply({ persistHint = true } = {}) {
    const { theme, opacity } = this;
    const glass = Number((opacity / 100).toFixed(2));
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.style.setProperty("--glass", String(glass));
    if (persistHint) {
      try {
        let existing = {};
        try {
          const parsed = JSON.parse(localStorage.getItem(BOOT_HINT_KEY) || "null");
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) existing = parsed;
        } catch {
          // 已有提示损坏时按空对象重建，避免阻塞外观提示写回
        }
        localStorage.setItem(BOOT_HINT_KEY, JSON.stringify({ ...existing, theme, glass }));
      } catch {
        // 写不进去只是下次首帧可能闪一下默认主题
      }
    }
    this.emit("change", { theme, opacity });
  }
}
