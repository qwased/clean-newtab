import { h } from "../../lib/dom.js";
import { icon } from "../../ui/icons.js";

const BUILTIN_MODULES = ["clock", "search", "shortcuts"];
const MODULE_LABELS = {
  clock: "时钟与日期",
  search: "搜索栏",
  shortcuts: "快捷方式"
};

const NARROW_BREAKPOINT = 560;
const VIEWPORT_MARGIN = 16;
const TOP_SAFE_MARGIN = 60;
const SNAP_THRESHOLD_PX = 8;
const DRAG_THRESHOLD_PX = 4;
const X_PCT_LIMIT = 48;
const Y_PCT_LIMIT = 45;

const round2 = (value) => Math.round(value * 100) / 100;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function centerToPct(cx, cy, vw, vh) {
  return {
    xPct: clamp(round2(((cx - vw / 2) / vw) * 100), -X_PCT_LIMIT, X_PCT_LIMIT),
    yPct: clamp(round2(((cy - vh / 2) / vh) * 100), -Y_PCT_LIMIT, Y_PCT_LIMIT)
  };
}

function pctToCenter(xPct, yPct, vw, vh) {
  return {
    cx: vw / 2 + (xPct / 100) * vw,
    cy: vh / 2 + (yPct / 100) * vh
  };
}

function clampCenter(cx, cy, rect, vw, vh, topbarRect = null) {
  const halfW = rect.width / 2;
  const halfH = rect.height / 2;
  const minX = VIEWPORT_MARGIN + halfW;
  const maxX = vw - VIEWPORT_MARGIN - halfW;
  const clampedCx = minX <= maxX ? clamp(cx, minX, maxX) : vw / 2;

  let topSafe = TOP_SAFE_MARGIN;
  if (topbarRect && clampedCx + halfW > topbarRect.left - 8) {
    topSafe = Math.max(topSafe, Math.ceil(topbarRect.bottom + 8));
  }
  const minY = topSafe + halfH;
  const maxY = vh - VIEWPORT_MARGIN - halfH;
  const clampedCy = minY <= maxY ? clamp(cy, minY, maxY) : Math.max(topSafe + halfH, vh / 2);
  return { cx: clampedCx, cy: clampedCy };
}

/**
 * 统一编辑模式与自由拖拽控制器。
 * 负责同步内置模块与插件的 free/flow 定位、渲染 .layout-handle 把手以及指针拖拽/居中磁吸。
 */
export class LayoutEditor {
  #layout;
  #editBtn;
  #stage;
  #pluginWidgetsRoot;
  #toast;
  #onToggleShortcutsEditing;
  #onOpenModuleSettings;
  #pluginHost;
  #editing = false;
  #drag = null;
  #ac = new AbortController();
  #unsubs = [];
  #observers = [];
  #guideX;
  #guideY;
  #topbarEl = null;

  /**
   * @param {{
   *   layout: any,
   *   editBtn: HTMLElement | null,
   *   stage: HTMLElement,
   *   pluginWidgetsRoot: HTMLElement | null,
   *   toast: import("../../ui/toast.js").Toast | null,
   *   onToggleShortcutsEditing?: ((editing: boolean) => void) | null,
   *   onOpenModuleSettings?: ((moduleId: string) => void) | null,
   *   pluginHost?: any
   * }} deps
   */
  constructor({
    layout,
    editBtn,
    stage,
    pluginWidgetsRoot,
    toast = null,
    onToggleShortcutsEditing = null,
    onOpenModuleSettings = null,
    pluginHost = null
  }) {
    this.#layout = layout;
    this.#editBtn = editBtn;
    this.#stage = stage;
    this.#pluginWidgetsRoot = pluginWidgetsRoot;
    this.#toast = toast;
    this.#onToggleShortcutsEditing = onToggleShortcutsEditing;
    this.#onOpenModuleSettings = onOpenModuleSettings;
    this.#pluginHost = pluginHost;

    this.#guideX = h("div", { class: "layout-guide layout-guide--x", "aria-hidden": "true", hidden: true });
    this.#guideY = h("div", { class: "layout-guide layout-guide--y", "aria-hidden": "true", hidden: true });
    document.body.append(this.#guideX, this.#guideY);

    this.#bind();
    this.refresh();
  }

  get isEditing() {
    return this.#editing;
  }

  /** 切换统一编辑模式 */
  setEditing(editing) {
    const next = Boolean(editing);
    if (next === this.#editing) return;
    if (!next) this.#cancelDrag();
    this.#editing = next;
    document.documentElement.classList.toggle("is-editing", next);
    this.#editBtn?.setAttribute("aria-pressed", String(next));
    this.#onToggleShortcutsEditing?.(next);
    if (next) {
      this.#toast?.show("整理模式：拖动模块把手调整位置 · 拖动快捷方式卡片排序 · 点击样式按钮定制", { duration: 6000 });
    }
    this.refresh();
  }

  /** 重新扫描已挂载的内置模块与插件并刷新位置样式和把手 */
  refresh() {
    const topbarRect = this.#getTopbarRect();
    for (const id of BUILTIN_MODULES) {
      this.#syncBuiltinModule(id, topbarRect);
    }
    this.#syncPlugins(topbarRect);
  }

  /** 清理事件监听、观察器与编辑把手 */
  dispose() {
    this.#cancelDrag();
    if (this.#editing) {
      this.#editing = false;
      document.documentElement.classList.remove("is-editing");
      this.#editBtn?.setAttribute("aria-pressed", "false");
      this.#onToggleShortcutsEditing?.(false);
    }
    this.#ac.abort();
    for (const unsub of this.#unsubs) unsub?.();
    this.#unsubs = [];
    for (const observer of this.#observers) observer.disconnect();
    this.#observers = [];
    for (const el of document.querySelectorAll("[data-layout-id]")) {
      this.#clearHandle(el);
    }
    this.#guideX.remove();
    this.#guideY.remove();
  }

  #bind() {
    const { signal } = this.#ac;
    this.#editBtn?.addEventListener("click", () => this.setEditing(!this.#editing), { signal });
    window.addEventListener("pointermove", (event) => this.#onPointerMove(event), { signal, passive: false });
    window.addEventListener("pointerup", (event) => this.#onPointerUp(event), { signal });
    window.addEventListener("pointercancel", (event) => this.#onPointerCancel(event), { signal });
    window.addEventListener("blur", () => this.#cancelDrag(), { signal });
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.#cancelDrag();
    }, { signal });
    window.addEventListener("resize", () => this.#onResize(), { signal });

    if (typeof this.#layout?.on === "function") {
      this.#unsubs.push(this.#layout.on("change", () => this.refresh()));
    }
    if (typeof this.#pluginHost?.onWidgetsChange === "function") {
      this.#unsubs.push(this.#pluginHost.onWidgetsChange(() => this.refresh()));
    }

    if (this.#pluginWidgetsRoot) {
      const pluginObserver = new MutationObserver(() => this.refresh());
      pluginObserver.observe(this.#pluginWidgetsRoot, { childList: true });
      this.#observers.push(pluginObserver);
    }

    const shortcutsEl = this.#getBuiltinElement("shortcuts");
    if (shortcutsEl) {
      // ShortcutGrid.#render() 会通过 reconcileChildren 重排直接子节点，需及时补回 .layout-handle
      const shortcutsObserver = new MutationObserver(() => {
        if (!this.#editing || shortcutsEl.hidden) return;
        if (!shortcutsEl.querySelector(":scope > .layout-handle")) {
          this.#syncBuiltinModule("shortcuts");
        }
      });
      shortcutsObserver.observe(shortcutsEl, { childList: true });
      this.#observers.push(shortcutsObserver);
    }
  }
  #getBuiltinElement(id) {
    return this.#stage?.querySelector(`#${id}`) || document.getElementById(id);
  }

  #getPluginElements() {
    if (typeof this.#pluginHost?.getWidgetElements === "function") {
      return this.#pluginHost.getWidgetElements();
    }
    if (!this.#pluginWidgetsRoot) return [];
    return [...this.#pluginWidgetsRoot.querySelectorAll(":scope > .plugin-widget[data-plugin-id]")];
  }

  #syncBuiltinModule(id, topbarRect = this.#getTopbarRect()) {
    const el = this.#getBuiltinElement(id);
    if (!el) return;
    const cfg = this.#layout.getModule?.(id);
    const enabled = cfg ? cfg.enabled !== false : !el.hidden;
    if (!enabled || el.hidden) {
      this.#clearHandle(el);
      this.#clearPosition(el);
      return;
    }

    el.dataset.layoutId = id;
    const pos = cfg?.position || { mode: "flow", xPct: 0, yPct: 0 };
    if (this.#drag?.el !== el) {
      this.#applyPosition(el, pos, topbarRect);
    }
    if (this.#editing) {
      this.#ensureHandle(el, {
        kind: "module",
        id,
        layoutId: id,
        label: MODULE_LABELS[id] || id,
        isFree: pos.mode === "free"
      });
    } else {
      this.#clearHandle(el);
    }
  }

  #syncPlugins(topbarRect = this.#getTopbarRect()) {
    const widgets = this.#getPluginElements();
    for (const el of widgets) {
      const pluginId = el.dataset.pluginId;
      if (!pluginId) continue;
      const layoutId = `plugin:${pluginId}`;
      el.dataset.layoutId = layoutId;

      const pluginCfg = this.#layout.getPluginLayout?.(pluginId);
      const widthPct = pluginCfg?.size?.widthPct;
      if (Number.isFinite(widthPct)) {
        el.style.setProperty("--plugin-custom-width", `${Math.round((720 * widthPct) / 100)}px`);
      } else {
        el.style.removeProperty("--plugin-custom-width");
      }

      const pos = pluginCfg?.position || { mode: "flow", xPct: 0, yPct: 0 };
      if (this.#drag?.el !== el) {
        this.#applyPosition(el, pos, topbarRect);
      }

      if (this.#editing) {
        this.#ensureHandle(el, {
          kind: "plugin",
          id: pluginId,
          layoutId,
          label: el.dataset.pluginName || pluginId,
          isFree: pos.mode === "free"
        });
      } else {
        this.#clearHandle(el);
      }
    }

    if (typeof this.#pluginHost?.syncContainerState === "function") {
      this.#pluginHost.syncContainerState();
    } else if (this.#pluginWidgetsRoot) {
      const allFree = widgets.length > 0 && widgets.every((w) => w.dataset.layoutMode === "free");
      if (allFree) this.#pluginWidgetsRoot.dataset.allFree = "true";
      else delete this.#pluginWidgetsRoot.dataset.allFree;
    }
  }

  #applyPosition(el, pos, topbarRect = this.#getTopbarRect()) {
    if (pos?.mode === "free") {
      el.dataset.layoutMode = "free";
      el.style.setProperty("--layout-x", String(pos.xPct ?? 0));
      el.style.setProperty("--layout-y", String(pos.yPct ?? 0));
      this.#clampFreeElement(el, pos, topbarRect);
    } else if (el.dataset.layoutMode === "free") {
      this.#clearPosition(el);
    }
  }

  #clearPosition(el) {
    delete el.dataset.layoutMode;
    el.style.removeProperty("--layout-x");
    el.style.removeProperty("--layout-y");
  }

  #clampFreeElement(el, pos, topbarRect = this.#getTopbarRect()) {
    if (window.innerWidth < NARROW_BREAKPOINT) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const { cx, cy } = pctToCenter(pos.xPct ?? 0, pos.yPct ?? 0, vw, vh);
    const clamped = clampCenter(cx, cy, rect, vw, vh, topbarRect);
    const next = centerToPct(clamped.cx, clamped.cy, vw, vh);
    el.style.setProperty("--layout-x", String(next.xPct));
    el.style.setProperty("--layout-y", String(next.yPct));
  }

  #getTopbarRect() {
    if (!this.#topbarEl || !this.#topbarEl.isConnected) {
      this.#topbarEl = document.querySelector(".topbar");
    }
    if (!this.#topbarEl) return null;
    const rect = this.#topbarEl.getBoundingClientRect();
    return rect.width && rect.height ? rect : null;
  }

  #onResize() {
    if (this.#drag || window.innerWidth < NARROW_BREAKPOINT) return;
    const topbarRect = this.#getTopbarRect();
    for (const id of BUILTIN_MODULES) {
      const el = this.#getBuiltinElement(id);
      const pos = this.#layout.getModule?.(id)?.position;
      if (el && pos?.mode === "free" && !el.hidden) this.#applyPosition(el, pos, topbarRect);
    }
    for (const el of this.#getPluginElements()) {
      const pos = this.#layout.getPluginLayout?.(el.dataset.pluginId)?.position;
      if (pos?.mode === "free") this.#applyPosition(el, pos, topbarRect);
    }
  }

  #ensureHandle(el, meta) {
    el.classList.add("layout-frame");
    let handle = el.querySelector(":scope > .layout-handle");
    if (!handle) {
      const labelEl = h("span", { class: "layout-handle__label", text: meta.label });
      const settingsBtn = h(
        "button",
        {
          type: "button",
          class: "layout-handle__btn",
          dataset: { handleAction: "settings" },
          title: "模块与样式设置",
          "aria-label": `设置${meta.label}`
        },
        icon("sliders", 13)
      );
      const resetBtn = h(
        "button",
        {
          type: "button",
          class: "layout-handle__btn layout-handle__btn--reset",
          dataset: { handleAction: "reset" },
          title: "归回默认位置",
          "aria-label": `重置${meta.label}位置`,
          hidden: !meta.isFree
        },
        icon("reset", 13)
      );
      handle = h(
        "div",
        { class: "layout-handle", dataset: { layoutHandle: meta.layoutId } },
        h("span", { class: "layout-handle__grip", "aria-hidden": "true" }, icon("drag-handle", 13)),
        labelEl,
        settingsBtn,
        resetBtn
      );
      handle.addEventListener("pointerdown", (event) => this.#onHandlePointerDown(event, el));
      handle.addEventListener("click", (event) => this.#onHandleClick(event, el));
      el.append(handle);
    } else {
      handle.dataset.layoutHandle = meta.layoutId;
      const labelEl = handle.querySelector(".layout-handle__label");
      if (labelEl) labelEl.textContent = meta.label;
      const resetBtn = handle.querySelector('[data-handle-action="reset"]');
      if (resetBtn) resetBtn.hidden = !meta.isFree;
    }
    handle.dataset.targetKind = meta.kind;
    handle.dataset.targetId = meta.id;
  }

  #clearHandle(el) {
    el.classList.remove("layout-frame", "is-layout-dragging");
    el.querySelector(":scope > .layout-handle")?.remove();
  }

  #onHandleClick(event, el) {
    const button = event.target.closest("[data-handle-action]");
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = el.querySelector(":scope > .layout-handle");
    const kind = handle?.dataset.targetKind;
    const id = handle?.dataset.targetId;
    if (!id) return;

    if (button.dataset.handleAction === "settings") {
      this.#onOpenModuleSettings?.(kind === "plugin" ? "plugins" : id);
    } else if (button.dataset.handleAction === "reset") {
      if (kind === "plugin") this.#layout.resetPluginPosition?.(id);
      else this.#layout.resetModulePosition?.(id);
    }
  }
  #onHandlePointerDown(event, el) {
    if (this.#drag || event.button !== 0 || !this.#editing) return;
    if (event.target.closest("button")) return;
    // 阻止冒泡，确保 #shortcuts 内部卡片的 DragSort 不会被抓手条误触发
    event.stopPropagation();
    if (window.innerWidth < NARROW_BREAKPOINT) return;

    const handle = el.querySelector(":scope > .layout-handle");
    const kind = handle?.dataset.targetKind;
    const id = handle?.dataset.targetId;
    if (!kind || !id) return;

    const currentPos = kind === "plugin"
      ? (this.#layout.getPluginLayout?.(id)?.position || { mode: "flow", xPct: 0, yPct: 0 })
      : (this.#layout.getModule?.(id)?.position || { mode: "flow", xPct: 0, yPct: 0 });

    const rect = el.getBoundingClientRect();
    this.#drag = {
      el,
      handle,
      kind,
      id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      rect,
      startCx: rect.left + rect.width / 2,
      startCy: rect.top + rect.height / 2,
      origPos: { ...currentPos },
      lastPct: null,
      topbarRect: this.#getTopbarRect(),
      started: false,
      frame: 0
    };
  }

  #onPointerMove(event) {
    const drag = this.#drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;

    if (!drag.started) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD_PX) return;
      event.preventDefault();
      this.#startDrag(drag);
    } else {
      event.preventDefault();
    }

    if (drag.frame) return;
    drag.frame = requestAnimationFrame(() => {
      drag.frame = 0;
      if (this.#drag === drag) this.#updateDrag(drag, drag.lastX, drag.lastY);
    });
  }

  #onPointerUp(event) {
    const drag = this.#drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.started) {
      this.#drag = null;
      return;
    }
    cancelAnimationFrame(drag.frame);
    const finalPct = this.#updateDrag(drag, event.clientX, event.clientY);
    this.#finishDrag(drag, finalPct);
  }

  #onPointerCancel(event) {
    const drag = this.#drag;
    if (drag && event.pointerId === drag.pointerId) this.#cancelDrag();
  }

  #startDrag(drag) {
    drag.started = true;
    document.documentElement.classList.add("is-dragging");
    drag.el.classList.add("is-layout-dragging");

    if (drag.origPos.mode !== "free") {
      drag.el.dataset.layoutMode = "free";
      const resetBtn = drag.handle.querySelector('[data-handle-action="reset"]');
      if (resetBtn) resetBtn.hidden = false;
      if (drag.kind === "plugin") {
        const widgets = this.#getPluginElements();
        if (typeof this.#pluginHost?.syncContainerState === "function") {
          this.#pluginHost.syncContainerState();
        } else if (this.#pluginWidgetsRoot && widgets.length > 0 && widgets.every((w) => w.dataset.layoutMode === "free")) {
          this.#pluginWidgetsRoot.dataset.allFree = "true";
        }
      }
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const initial = centerToPct(drag.startCx, drag.startCy, vw, vh);
      drag.el.style.setProperty("--layout-x", String(initial.xPct));
      drag.el.style.setProperty("--layout-y", String(initial.yPct));
      // 转为 free 定位后重测一次视觉尺寸（插件卡片可能切换为 352/720px 基准宽度）
      drag.rect = drag.el.getBoundingClientRect();
    }

    try {
      drag.handle.setPointerCapture(drag.pointerId);
    } catch {
      // 个别环境不支持指针捕获时，依赖 window 上的监听器继续追踪
    }
    this.#updateDrag(drag, drag.lastX, drag.lastY);
  }

  #updateDrag(drag, pointerX, pointerY) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rawCx = drag.startCx + (pointerX - drag.startX);
    const rawCy = drag.startCy + (pointerY - drag.startY);

    const snapX = Math.abs(rawCx - vw / 2) <= SNAP_THRESHOLD_PX;
    const snapY = Math.abs(rawCy - vh / 2) <= SNAP_THRESHOLD_PX;
    const targetCx = snapX ? vw / 2 : rawCx;
    const targetCy = snapY ? vh / 2 : rawCy;

    this.#guideX.hidden = !snapX;
    this.#guideY.hidden = !snapY;

    const clamped = clampCenter(targetCx, targetCy, drag.rect, vw, vh, drag.topbarRect);
    const next = centerToPct(clamped.cx, clamped.cy, vw, vh);
    if (snapX && Math.abs(clamped.cx - vw / 2) < 1) next.xPct = 0;
    if (snapY && Math.abs(clamped.cy - vh / 2) < 1) next.yPct = 0;

    drag.lastPct = next;
    drag.el.style.setProperty("--layout-x", String(next.xPct));
    drag.el.style.setProperty("--layout-y", String(next.yPct));
    return next;
  }

  #finishDrag(drag, finalPct) {
    this.#drag = null;
    this.#hideGuides();
    document.documentElement.classList.remove("is-dragging");
    drag.el.classList.remove("is-layout-dragging");

    const pos = { mode: "free", xPct: finalPct.xPct, yPct: finalPct.yPct };
    if (drag.kind === "plugin") {
      this.#layout.setPluginPosition?.(drag.id, pos);
    } else {
      this.#layout.setModulePosition?.(drag.id, pos);
    }
  }

  #cancelDrag() {
    const drag = this.#drag;
    if (!drag) return;
    this.#drag = null;
    cancelAnimationFrame(drag.frame);
    this.#hideGuides();
    if (!drag.started) return;

    document.documentElement.classList.remove("is-dragging");
    drag.el.classList.remove("is-layout-dragging");
    this.#applyPosition(drag.el, drag.origPos);
    this.refresh();
  }

  #hideGuides() {
    this.#guideX.hidden = true;
    this.#guideY.hidden = true;
  }
}
