import { collectRefs, h } from "../../lib/dom.js";
import { confirmDialog } from "../../ui/confirm.js";

function renderSegmented(group, options) {
  return options.map(([value, label]) => `
    <button type="button" class="segmented__item" role="radio" data-seg-group="${group}" data-value="${value}">
      <span>${label}</span>
    </button>`).join("");
}

const SECTIONS_TEMPLATE = `
  <div class="layout-sections" data-ref="sections">
    <section class="layout-card" data-layout-section="clock">
      <header class="layout-card__header">
        <h3 class="layout-card__title">时钟与日期</h3>
        <div class="layout-card__header-actions">
          <button type="button" class="btn btn--ghost btn--sm" data-ref="clockResetPos" data-reset-pos="clock">重置位置</button>
          <label class="switch">
            <input type="checkbox" data-ref="clockEnabled" data-toggle-enabled="clock">
            <span class="switch__track" aria-hidden="true"></span>
            <span>加载并显示</span>
          </label>
        </div>
      </header>
      <div class="layout-card__body" data-ref="clockBody">
        <div class="layout-row">
          <label class="layout-row__label" for="layout-clock-scale">显示缩放</label>
          <div class="layout-slider">
            <input type="range" class="range" id="layout-clock-scale" min="50" max="150" step="1" data-ref="clockScale">
            <output class="layout-slider__value" data-ref="clockScaleVal"></output>
          </div>
        </div>
        <div class="layout-row">
          <span class="layout-row__label">背景材质</span>
          <div class="segmented" role="radiogroup" aria-label="时钟背景材质" data-ref="clockSurface">
            ${renderSegmented("clock.surface", [["none", "无"], ["glass", "玻璃"], ["solid", "实色"]])}
          </div>
        </div>
        <div class="layout-row">
          <span class="layout-row__label">对齐方式</span>
          <div class="segmented" role="radiogroup" aria-label="时钟对齐方式" data-ref="clockAlign">
            ${renderSegmented("clock.align", [["left", "左"], ["center", "中"], ["right", "右"]])}
          </div>
        </div>
        <div class="layout-row">
          <span class="layout-row__label">圆角大小</span>
          <div class="segmented" role="radiogroup" aria-label="时钟圆角大小" data-ref="clockRadius">
            ${renderSegmented("clock.radius", [["sm", "小"], ["md", "中"], ["lg", "大"]])}
          </div>
        </div>
        <div class="layout-row">
          <span class="layout-row__label">内容显示</span>
          <div class="layout-toggles">
            <label class="switch">
              <input type="checkbox" data-ref="clockShowDate">
              <span class="switch__track" aria-hidden="true"></span>
              <span>显示日期</span>
            </label>
            <label class="switch">
              <input type="checkbox" data-ref="clockShowSeconds">
              <span class="switch__track" aria-hidden="true"></span>
              <span>显示秒数</span>
            </label>
          </div>
        </div>
      </div>
    </section>
    <section class="layout-card" data-layout-section="search">
      <header class="layout-card__header">
        <h3 class="layout-card__title">搜索栏</h3>
        <div class="layout-card__header-actions">
          <button type="button" class="btn btn--ghost btn--sm" data-ref="searchResetPos" data-reset-pos="search">重置位置</button>
          <label class="switch">
            <input type="checkbox" data-ref="searchEnabled" data-toggle-enabled="search">
            <span class="switch__track" aria-hidden="true"></span>
            <span>加载并显示</span>
          </label>
        </div>
      </header>
      <div class="layout-card__body" data-ref="searchBody">
        <div class="layout-row">
          <label class="layout-row__label" for="layout-search-width">宽度比例</label>
          <div class="layout-slider">
            <input type="range" class="range" id="layout-search-width" min="40" max="150" step="1" data-ref="searchWidthPct">
            <output class="layout-slider__value" data-ref="searchWidthPctVal"></output>
            <div class="layout-presets">
              <button type="button" class="btn btn--outline btn--sm" data-search-width="50">50%</button>
              <button type="button" class="btn btn--outline btn--sm" data-search-width="100">100%</button>
            </div>
          </div>
        </div>
        <div class="layout-row">
          <label class="layout-row__label" for="layout-search-height">高度</label>
          <div class="layout-slider">
            <input type="range" class="range" id="layout-search-height" min="40" max="68" step="1" data-ref="searchHeight">
            <output class="layout-slider__value" data-ref="searchHeightVal"></output>
          </div>
        </div>
        <div class="layout-row">
          <span class="layout-row__label">表面材质</span>
          <div class="segmented" role="radiogroup" aria-label="搜索栏表面材质" data-ref="searchSurface">
            ${renderSegmented("search.surface", [["glass", "玻璃"], ["solid", "实色"]])}
          </div>
        </div>
        <div class="layout-row">
          <span class="layout-row__label">圆角大小</span>
          <div class="segmented" role="radiogroup" aria-label="搜索栏圆角大小" data-ref="searchRadius">
            ${renderSegmented("search.radius", [["sm", "小"], ["md", "中"], ["lg", "大"], ["full", "胶囊"]])}
          </div>
        </div>
        <div class="layout-row">
          <span class="layout-row__label">阴影强度</span>
          <div class="segmented" role="radiogroup" aria-label="搜索栏阴影强度" data-ref="searchShadow">
            ${renderSegmented("search.shadow", [["none", "无"], ["sm", "轻"], ["md", "中"]])}
          </div>
        </div>
        <div class="layout-row">
          <span class="layout-row__label">边框描边</span>
          <div class="layout-toggles">
            <label class="switch">
              <input type="checkbox" data-ref="searchBorder">
              <span class="switch__track" aria-hidden="true"></span>
              <span>显示边框</span>
            </label>
          </div>
        </div>
      </div>
    </section>
    <section class="layout-card" data-layout-section="shortcuts">
      <header class="layout-card__header">
        <h3 class="layout-card__title">快捷方式栏</h3>
        <div class="layout-card__header-actions">
          <button type="button" class="btn btn--ghost btn--sm" data-ref="shortcutsResetPos" data-reset-pos="shortcuts">重置位置</button>
          <label class="switch">
            <input type="checkbox" data-ref="shortcutsEnabled" data-toggle-enabled="shortcuts">
            <span class="switch__track" aria-hidden="true"></span>
            <span>加载并显示</span>
          </label>
        </div>
      </header>
      <div class="layout-card__body" data-ref="shortcutsBody">
        <div class="layout-row">
          <label class="layout-row__label" for="layout-shortcuts-width">区域宽度</label>
          <div class="layout-slider">
            <input type="range" class="range" id="layout-shortcuts-width" min="40" max="140" step="1" data-ref="shortcutsWidthPct">
            <output class="layout-slider__value" data-ref="shortcutsWidthPctVal"></output>
          </div>
        </div>
        <div class="layout-row">
          <label class="layout-row__label" for="layout-shortcuts-tile">图标尺寸</label>
          <div class="layout-slider">
            <input type="range" class="range" id="layout-shortcuts-tile" min="44" max="84" step="1" data-ref="shortcutsTileSize">
            <output class="layout-slider__value" data-ref="shortcutsTileSizeVal"></output>
          </div>
        </div>
        <div class="layout-row">
          <span class="layout-row__label">图标底材质</span>
          <div class="segmented" role="radiogroup" aria-label="快捷方式图标底材质" data-ref="shortcutsSurface">
            ${renderSegmented("shortcuts.surface", [["glass", "玻璃"], ["solid", "实色"]])}
          </div>
        </div>
        <div class="layout-row">
          <span class="layout-row__label">图标圆角</span>
          <div class="segmented" role="radiogroup" aria-label="快捷方式图标圆角" data-ref="shortcutsRadius">
            ${renderSegmented("shortcuts.radius", [["sm", "小"], ["md", "中"], ["lg", "大"], ["full", "圆形"]])}
          </div>
        </div>
        <div class="layout-row">
          <span class="layout-row__label">排列对齐</span>
          <div class="segmented" role="radiogroup" aria-label="快捷方式排列对齐" data-ref="shortcutsAlign">
            ${renderSegmented("shortcuts.align", [["center", "居中"], ["start", "左对齐"]])}
          </div>
        </div>
        <div class="layout-row">
          <span class="layout-row__label">文字标签</span>
          <div class="layout-toggles">
            <label class="switch">
              <input type="checkbox" data-ref="shortcutsShowNames">
              <span class="switch__track" aria-hidden="true"></span>
              <span>显示名称</span>
            </label>
          </div>
        </div>
      </div>
    </section>
    <section class="layout-card" data-layout-section="plugins">
      <header class="layout-card__header">
        <h3 class="layout-card__title">自定义插件位置</h3>
      </header>
      <p class="hint" data-ref="pluginsEmpty">当前没有自由摆放的插件。进入整理模式后，拖动插件卡片顶部把手即可自由调整位置。</p>
      <div class="layout-plugins" data-ref="pluginsList" hidden></div>
    </section>
  </div>`;

const ACTIONS_TEMPLATE = `
  <div class="dialog__actions" data-ref="actions">
    <button type="button" class="btn btn--danger-ghost dialog__actions-start" data-ref="resetAllBtn">全部恢复默认</button>
    <button type="button" class="btn btn--primary" data-ref="doneBtn">完成</button>
  </div>`;

/**
 * 模块与布局设置面板：集中配置内置模块的显隐、尺寸、样式与自定义位置，以及自由摆放的插件位置归位。
 * 可挂载到独立弹出窗口页面，也可嵌入回退弹窗中使用。
 */
export class LayoutSettingsPanel {
  #layout;
  #plugins;
  #toast;
  #onDone;
  #onPreviewSize;
  #onClearPreview;
  #refs;
  #unsubs = [];
  #focusTimer = null;
  #active = true;

  /**
   * @param {{
   *   sectionsContainer: HTMLElement,
   *   actionsContainer?: HTMLElement | null,
   *   layout: any,
   *   plugins?: any,
   *   toast?: import("../../ui/toast.js").Toast | null,
   *   onDone?: (() => void) | null,
   *   onPreviewSize?: ((moduleId: string, patch: Record<string, number>) => void) | null,
   *   onClearPreview?: ((moduleId?: string) => void) | null
   * }} deps
   */
  constructor({
    sectionsContainer,
    actionsContainer = null,
    layout,
    plugins = null,
    toast = null,
    onDone = null,
    onPreviewSize = null,
    onClearPreview = null
  }) {
    this.#layout = layout;
    this.#plugins = plugins;
    this.#toast = toast;
    this.#onDone = onDone;
    this.#onPreviewSize = onPreviewSize;
    this.#onClearPreview = onClearPreview;

    if (actionsContainer) {
      sectionsContainer.innerHTML = SECTIONS_TEMPLATE;
      actionsContainer.innerHTML = ACTIONS_TEMPLATE;
      this.#refs = {
        ...collectRefs(sectionsContainer),
        ...collectRefs(actionsContainer)
      };
    } else {
      sectionsContainer.innerHTML = SECTIONS_TEMPLATE + ACTIONS_TEMPLATE;
      this.#refs = collectRefs(sectionsContainer);
    }

    this.#bind();
    this.render();
  }

  /** 控制是否响应外部存储变更重绘（如弹窗关闭时暂停刷新） */
  setActive(active) {
    this.#active = Boolean(active);
  }

  /** 重新从 LayoutService 读取状态并同步表单控件 */
  render() {
    const state = this.#layout.getState?.();
    if (!state) return;
    const refs = this.#refs;
    const { clock, search, shortcuts } = state.modules;

    // 时钟与日期
    this.#syncModuleHeader("clock", clock, refs.clockEnabled, refs.clockResetPos, refs.clockBody);
    this.#syncRange(refs.clockScale, refs.clockScaleVal, clock.size.scale, "%");
    this.#syncSegmented(refs.clockSurface, clock.style.surface);
    this.#syncSegmented(refs.clockAlign, clock.style.align);
    this.#syncSegmented(refs.clockRadius, clock.style.radius);
    refs.clockShowDate.checked = Boolean(clock.style.showDate);
    refs.clockShowSeconds.checked = Boolean(clock.style.showSeconds);

    // 搜索栏
    this.#syncModuleHeader("search", search, refs.searchEnabled, refs.searchResetPos, refs.searchBody);
    this.#syncRange(refs.searchWidthPct, refs.searchWidthPctVal, search.size.widthPct, "%");
    this.#syncRange(refs.searchHeight, refs.searchHeightVal, search.size.height, "px");
    this.#syncSegmented(refs.searchSurface, search.style.surface);
    this.#syncSegmented(refs.searchRadius, search.style.radius);
    this.#syncSegmented(refs.searchShadow, search.style.shadow);
    refs.searchBorder.checked = Boolean(search.style.border);

    // 快捷方式栏
    this.#syncModuleHeader("shortcuts", shortcuts, refs.shortcutsEnabled, refs.shortcutsResetPos, refs.shortcutsBody);
    this.#syncRange(refs.shortcutsWidthPct, refs.shortcutsWidthPctVal, shortcuts.size.widthPct, "%");
    this.#syncRange(refs.shortcutsTileSize, refs.shortcutsTileSizeVal, shortcuts.size.tileSize, "px");
    this.#syncSegmented(refs.shortcutsSurface, shortcuts.style.surface);
    this.#syncSegmented(refs.shortcutsRadius, shortcuts.style.radius);
    this.#syncSegmented(refs.shortcutsAlign, shortcuts.style.align);
    refs.shortcutsShowNames.checked = Boolean(shortcuts.style.showNames);

    // 自定义插件位置
    this.#renderPlugins(state.plugins || {});
  }

  /** 滚动并短暂高亮指定模块分区（clock | search | shortcuts | plugins） */
  focusSection(focusModuleId) {
    this.clearFocus();
    if (!focusModuleId) return;
    const section = this.#refs.sections.querySelector(`[data-layout-section="${CSS.escape(focusModuleId)}"]`);
    if (!section) return;
    section.classList.add("is-focused");
    section.scrollIntoView({ block: "nearest", behavior: "smooth" });
    this.#focusTimer = setTimeout(() => section.classList.remove("is-focused"), 1800);
  }

  clearFocus() {
    clearTimeout(this.#focusTimer);
    this.#focusTimer = null;
    this.#refs.sections.querySelectorAll(".layout-card.is-focused").forEach((el) => {
      el.classList.remove("is-focused");
    });
  }

  dispose() {
    this.clearFocus();
    for (const unsub of this.#unsubs) unsub?.();
    this.#unsubs = [];
  }

  #bind() {
    const refs = this.#refs;

    refs.doneBtn.addEventListener("click", () => this.#onDone?.());
    refs.resetAllBtn.addEventListener("click", () => { void this.#resetAll(); });

    refs.sections.addEventListener("click", (event) => {
      const segBtn = event.target.closest("[data-seg-group]");
      if (segBtn) {
        const [moduleId, key] = segBtn.dataset.segGroup.split(".");
        this.#layout.updateModuleStyle?.(moduleId, { [key]: segBtn.dataset.value });
        return;
      }
      const presetBtn = event.target.closest("[data-search-width]");
      if (presetBtn) {
        const widthPct = Number(presetBtn.dataset.searchWidth);
        this.#onClearPreview?.("search");
        this.#layout.updateModuleSize?.("search", { widthPct });
        return;
      }
      const resetPosBtn = event.target.closest("[data-reset-pos]");
      if (resetPosBtn) {
        this.#layout.resetModulePosition?.(resetPosBtn.dataset.resetPos);
        this.#toast?.show("已恢复默认位置");
        return;
      }
      const pluginResetBtn = event.target.closest("[data-plugin-reset]");
      if (pluginResetBtn) {
        this.#layout.resetPluginPosition?.(pluginResetBtn.dataset.pluginReset);
        this.#toast?.show("插件已归回默认槽位");
      }
    });

    refs.sections.addEventListener("change", (event) => {
      const enabledToggle = event.target.closest("[data-toggle-enabled]");
      if (enabledToggle) {
        this.#layout.setModuleEnabled?.(enabledToggle.dataset.toggleEnabled, enabledToggle.checked);
      }
    });

    // 时钟控件
    this.#bindRange(refs.clockScale, refs.clockScaleVal, "%", "clock", (value) => ({ scale: value }));
    refs.clockShowDate.addEventListener("change", () => {
      this.#layout.updateModuleStyle?.("clock", { showDate: refs.clockShowDate.checked });
    });
    refs.clockShowSeconds.addEventListener("change", () => {
      this.#layout.updateModuleStyle?.("clock", { showSeconds: refs.clockShowSeconds.checked });
    });

    // 搜索栏控件
    this.#bindRange(refs.searchWidthPct, refs.searchWidthPctVal, "%", "search", (value) => ({ widthPct: value }));
    this.#bindRange(refs.searchHeight, refs.searchHeightVal, "px", "search", (value) => ({ height: value }));
    refs.searchBorder.addEventListener("change", () => {
      this.#layout.updateModuleStyle?.("search", { border: refs.searchBorder.checked });
    });

    // 快捷方式栏控件
    this.#bindRange(refs.shortcutsWidthPct, refs.shortcutsWidthPctVal, "%", "shortcuts", (value) => ({ widthPct: value }));
    this.#bindRange(refs.shortcutsTileSize, refs.shortcutsTileSizeVal, "px", "shortcuts", (value) => ({ tileSize: value }));
    refs.shortcutsShowNames.addEventListener("change", () => {
      this.#layout.updateModuleStyle?.("shortcuts", { showNames: refs.shortcutsShowNames.checked });
    });

    if (typeof this.#layout?.on === "function") {
      this.#unsubs.push(this.#layout.on("change", () => {
        if (this.#active) this.render();
      }));
    }
    if (typeof this.#plugins?.on === "function") {
      this.#unsubs.push(this.#plugins.on("change", () => {
        if (this.#active) this.render();
      }));
    }
  }

  #bindRange(input, output, unit, moduleId, makePatch) {
    input.addEventListener("input", () => {
      const value = Number(input.value);
      output.textContent = `${value}${unit}`;
      const patch = makePatch(value);
      if (this.#onPreviewSize) {
        this.#onPreviewSize(moduleId, patch);
      } else {
        this.#layout.updateModuleSize?.(moduleId, patch);
      }
    });
    input.addEventListener("change", () => {
      const value = Number(input.value);
      output.textContent = `${value}${unit}`;
      const patch = makePatch(value);
      this.#onClearPreview?.(moduleId);
      this.#layout.updateModuleSize?.(moduleId, patch);
    });
  }

  async #resetAll() {
    const ok = await confirmDialog({
      title: "全部恢复默认",
      message: "将重置所有内置模块和插件的位置、尺寸与样式设置，确定继续吗？",
      confirmLabel: "恢复默认",
      danger: true
    });
    if (!ok) return;
    this.#onClearPreview?.();
    await this.#layout.resetAll?.();
    this.#toast?.show("已恢复默认布局与样式");
  }

  #syncModuleHeader(id, cfg, enabledInput, resetPosBtn, bodyEl) {
    const enabled = cfg.enabled !== false;
    enabledInput.checked = enabled;
    resetPosBtn.disabled = cfg.position?.mode !== "free";
    bodyEl.classList.toggle("is-disabled", !enabled);
    bodyEl.querySelectorAll("input, button").forEach((control) => {
      control.disabled = !enabled;
    });
    if (id === "search") {
      bodyEl.querySelectorAll("[data-search-width]").forEach((btn) => {
        btn.classList.toggle("is-active", Number(btn.dataset.searchWidth) === cfg.size.widthPct);
      });
    }
  }

  #syncRange(input, output, value, unit) {
    if (document.activeElement !== input || Number(input.value) !== value) {
      input.value = String(value);
    }
    output.textContent = `${value}${unit}`;
  }

  #syncSegmented(container, value) {
    container.querySelectorAll("[data-value]").forEach((button) => {
      const selected = button.dataset.value === value;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-checked", String(selected));
    });
  }

  #renderPlugins(pluginsMap) {
    const refs = this.#refs;
    const freePlugins = Object.entries(pluginsMap).filter(([, cfg]) => cfg?.position?.mode === "free");
    refs.pluginsEmpty.hidden = freePlugins.length > 0;
    refs.pluginsList.hidden = freePlugins.length === 0;
    if (!freePlugins.length) {
      refs.pluginsList.replaceChildren();
      return;
    }

    const rows = freePlugins.map(([pluginId, cfg]) => {
      const pluginName = this.#resolvePluginName(pluginId);
      const { xPct = 0, yPct = 0 } = cfg.position || {};
      return h(
        "div",
        { class: "layout-plugin-row", dataset: { pluginId } },
        h(
          "div",
          { class: "layout-plugin-row__info" },
          h("span", { class: "layout-plugin-row__name", text: pluginName }),
          h("span", { class: "layout-plugin-row__meta", text: `${pluginId} · (${xPct}%, ${yPct}%)` })
        ),
        h("button", {
          type: "button",
          class: "btn btn--outline btn--sm",
          dataset: { pluginReset: pluginId },
          text: "归回默认槽位"
        })
      );
    });
    refs.pluginsList.replaceChildren(...rows);
  }

  #resolvePluginName(pluginId) {
    const fromService = this.#plugins?.find?.(pluginId)?.manifest?.name;
    if (fromService) return fromService;
    const fromDom = document.querySelector(`.plugin-widget[data-plugin-id="${CSS.escape(pluginId)}"]`)?.dataset.pluginName;
    return fromDom || pluginId;
  }
}
