import { collectRefs, h } from "../../lib/dom.js";
import { registerDismissable } from "../../ui/dismiss.js";
import { hydrateIcons } from "../../ui/icons.js";
import { OPACITY_MAX, OPACITY_MIN, THEME_LABELS } from "./appearance-service.js";

const THEME_ICONS = { auto: "monitor", light: "sun", dark: "moon" };

/** 外观面板：主题三选一 + 界面不透明度滑杆。锚定在工具栏按钮下方。 */
export class AppearancePopover {
  #appearance;
  #anchor;
  #onOpenLayout;
  #el;
  #refs;

  /**
   * @param {{
   *   appearance: import("./appearance-service.js").AppearanceService,
   *   anchor: HTMLElement,
   *   onOpenLayout?: (() => void) | null
   * }} deps
   */
  constructor({ appearance, anchor, onOpenLayout = null }) {
    this.#appearance = appearance;
    this.#anchor = anchor;
    this.#onOpenLayout = onOpenLayout;
    this.#el = this.#build();
    this.#refs = collectRefs(this.#el);
    this.#bind();
    this.#render();
    appearance.on("change", () => this.#render());
  }

  toggle() {
    this.#setOpen(this.#el.hidden);
  }

  #build() {
    const themeButtons = Object.entries(THEME_LABELS).map(([value, label]) => `
      <button type="button" class="segmented__item" role="radio" data-value="${value}">
        <i data-icon="${THEME_ICONS[value]}" data-size="15"></i><span>${label}</span>
      </button>`).join("");

    const el = h("div", { class: "popover appearance", role: "dialog", "aria-label": "外观", hidden: true });
    el.innerHTML = `
      <div class="popover__group">
        <span class="popover__label">主题</span>
        <div class="segmented" role="radiogroup" aria-label="主题" data-ref="themes">${themeButtons}</div>
      </div>
      <div class="popover__group">
        <label class="popover__label" for="appearance-opacity">
          <span>界面不透明度</span>
          <output class="popover__value" data-ref="value"></output>
        </label>
        <input type="range" class="range" id="appearance-opacity" data-ref="range"
               min="${OPACITY_MIN}" max="${OPACITY_MAX}" step="1">
        <p class="hint">调节搜索栏、按钮与图标底的通透程度，配合壁纸使用效果最佳。</p>
      </div>
      <button type="button" class="btn btn--outline btn--sm" data-ref="layoutBtn">
        <i data-icon="layout" data-size="15"></i><span>模块与布局设置…</span>
      </button>`;
    hydrateIcons(el);
    document.body.append(el);
    return el;
  }

  #bind() {
    this.#refs.themes.addEventListener("click", (event) => {
      const button = event.target.closest("[data-value]");
      if (button) this.#appearance.setTheme(button.dataset.value);
    });
    this.#refs.range.addEventListener("input", () => this.#appearance.previewOpacity(this.#refs.range.value));
    this.#refs.range.addEventListener("change", () => this.#appearance.setOpacity(this.#refs.range.value));
    this.#refs.layoutBtn.addEventListener("click", () => {
      this.#setOpen(false);
      this.#onOpenLayout?.();
    });

    registerDismissable({
      isOpen: () => !this.#el.hidden,
      contains: (target) => this.#el.contains(target) || this.#anchor.contains(target),
      close: () => this.#setOpen(false)
    });
  }

  #setOpen(open) {
    this.#el.hidden = !open;
    this.#anchor.setAttribute("aria-expanded", String(open));
    this.#anchor.classList.toggle("is-active", open);
  }

  #render() {
    const { theme, opacity } = this.#appearance;
    this.#refs.themes.querySelectorAll("[data-value]").forEach((button) => {
      const selected = button.dataset.value === theme;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-checked", String(selected));
    });
    // 拖动过程中不要反过来改写滑杆的值，否则会打断拖动
    if (document.activeElement !== this.#refs.range || Number(this.#refs.range.value) !== opacity) {
      this.#refs.range.value = String(opacity);
    }
    this.#refs.value.textContent = `${opacity}%`;
  }
}
