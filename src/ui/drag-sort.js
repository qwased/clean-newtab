import { prefersReducedMotion } from "../lib/dom.js";

/** 指针移动超过这个距离才算开始拖拽，否则当作点击 */
const START_THRESHOLD_PX = 6;
/** 松手后的这段时间内吞掉容器上的 click，避免拖拽被当成一次点击 */
const CLICK_SUPPRESS_MS = 400;
const FLIP_MS = 200;
const SETTLE_MS = 220;
const EASING = "cubic-bezier(0.2, 0, 0, 1)";
const LIFT = "scale(1.04)";

/** 拖拽期间写到被拖元素上的内联样式，结束时逐一清除 */
const FLOATING_STYLES = ["position", "left", "top", "width", "height", "margin", "z-index", "transition", "transform"];

/**
 * 网格内的拖拽排序，与业务无关。
 *
 *   const sorter = new DragSort(container, {
 *     itemSelector: ".shortcut[data-id]",   // 可排序的直接子元素
 *     ignoreSelector: ".shortcut__badge",   // 在这些元素上按下不触发拖拽
 *     isEnabled: () => editing,
 *     getId: (el) => el.dataset.id,
 *     onDrop: (orderedIds) => { ... }       // 松手后按新的 DOM 顺序给出全部 id
 *   });
 *
 * 做法：被拖元素脱离网格浮在指针下，原位置放一个等大的占位块；
 * 占位块随指针在网格里移动，其余元素用 FLIP 动画让位；松手时用被拖元素换掉占位块。
 * 容器里不匹配 itemSelector 的尾部元素（例如「添加」按钮）始终留在最后。
 *
 * 样式钩子：被拖元素 .is-dragging，占位块 .drag-placeholder，<html> .is-dragging。
 */
export class DragSort {
  #container;
  #options;
  #abort = new AbortController();
  #state = null;
  #suppressClickUntil = 0;

  constructor(container, { itemSelector, ignoreSelector = null, isEnabled = () => true, getId, onDrop }) {
    this.#container = container;
    this.#options = { itemSelector, ignoreSelector, isEnabled, getId, onDrop };
    const { signal } = this.#abort;

    container.addEventListener("pointerdown", (event) => this.#onPointerDown(event), { signal });
    window.addEventListener("pointermove", (event) => this.#onPointerMove(event), { passive: false, signal });
    window.addEventListener("pointerup", (event) => this.#onPointerUp(event), { signal });
    window.addEventListener("pointercancel", (event) => this.#onPointerCancel(event), { signal });
    // 窗口失焦时可能收不到 pointerup，主动取消以免元素卡在浮动状态
    window.addEventListener("blur", () => this.cancel(), { signal });
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.cancel();
    }, { signal });
    // 捕获阶段拦截：拖拽松手后浏览器紧跟着派发的 click 不应到达任何子元素
    container.addEventListener("click", (event) => {
      if (Date.now() >= this.#suppressClickUntil) return;
      this.#suppressClickUntil = 0;
      event.preventDefault();
      event.stopPropagation();
    }, { capture: true, signal });
  }

  get isDragging() {
    return Boolean(this.#state?.started);
  }

  /** 放弃进行中的拖拽，恢复拖动前的顺序（外部数据变化、退出整理模式时调用） */
  cancel() {
    const state = this.#state;
    if (!state) return;
    this.#state = null;
    cancelAnimationFrame(state.frame);
    if (!state.started) return;

    state.placeholder.remove();
    this.#land(state.item, null);
    this.#restoreOrder(state.originalOrder);
    this.#suppressClickUntil = Date.now() + CLICK_SUPPRESS_MS;
  }

  /** 彻底移除所有事件监听并取消当前拖拽（模块卸载时调用） */
  destroy() {
    this.cancel();
    this.#suppressClickUntil = 0;
    this.#abort.abort();
  }

  // ---------- 指针事件 ----------

  #onPointerDown(event) {
    const { itemSelector, ignoreSelector, isEnabled } = this.#options;
    if (this.#state || event.button !== 0 || !isEnabled()) return;
    if (ignoreSelector && event.target.closest(ignoreSelector)) return;
    const item = event.target.closest(itemSelector);
    if (!item || item.parentNode !== this.#container) return;

    // 先只记录候选；移动超过阈值后才真正开始拖拽
    this.#state = {
      item,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      started: false,
      placeholder: null,
      frame: 0,
      originalOrder: this.#items()
    };
  }

  #onPointerMove(event) {
    const state = this.#state;
    if (!state || event.pointerId !== state.pointerId) return;
    state.lastX = event.clientX;
    state.lastY = event.clientY;

    if (!state.started) {
      if (Math.hypot(event.clientX - state.startX, event.clientY - state.startY) < START_THRESHOLD_PX) return;
      event.preventDefault();
      this.#start(event.pointerId);
      return;
    }

    // 拖拽过程中阻止文本选择与触摸滚动；位置更新合并到下一帧
    event.preventDefault();
    if (state.frame) return;
    state.frame = requestAnimationFrame(() => {
      state.frame = 0;
      if (this.#state === state) this.#follow(state.lastX, state.lastY);
    });
  }

  #onPointerUp(event) {
    const state = this.#state;
    if (!state || event.pointerId !== state.pointerId) return;
    if (!state.started) {
      this.#state = null;
      return;
    }
    // 松手可能早于下一帧：先用松手位置同步更新一次，落点才不会停在上一帧
    cancelAnimationFrame(state.frame);
    this.#follow(event.clientX, event.clientY);
    this.#drop();
  }

  #onPointerCancel(event) {
    // 指针被系统打断（切换窗口、触摸被浏览器接管），放弃本次排序
    if (this.#state && event.pointerId === this.#state.pointerId) this.cancel();
  }

  // ---------- 拖拽过程 ----------

  #start(pointerId) {
    const state = this.#state;
    const { item } = state;
    state.started = true;
    document.documentElement.classList.add("is-dragging");
    item.classList.add("is-dragging");

    const rect = item.getBoundingClientRect();
    state.placeholder = document.createElement("div");
    state.placeholder.className = "drag-placeholder";
    state.placeholder.setAttribute("aria-hidden", "true");
    state.placeholder.style.width = `${rect.width}px`;
    state.placeholder.style.height = `${rect.height}px`;
    this.#container.insertBefore(state.placeholder, item);

    Object.assign(item.style, {
      position: "fixed",
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      margin: "0",
      zIndex: "1000",
      transition: "none"
    });
    // 移到 body 下再固定定位：祖先元素上如果有 transform，会改变 fixed 的参照系
    document.body.append(item);

    try {
      // 指针移出元素范围后仍能持续收到事件
      item.setPointerCapture(pointerId);
    } catch {
      // 个别环境不支持指针捕获，window 上的监听可以兜底
    }
    this.#follow(state.lastX, state.lastY);
  }

  #follow(x, y) {
    const state = this.#state;
    state.item.style.transform = `translate3d(${x - state.startX}px, ${y - state.startY}px, 0) ${LIFT}`;
    this.#movePlaceholder(this.#findInsertBefore(x, y));
  }

  #drop() {
    const state = this.#state;
    this.#state = null;
    const { item, placeholder } = state;
    const floatingRect = item.getBoundingClientRect();

    this.#land(item, placeholder);
    this.#suppressClickUntil = Date.now() + CLICK_SUPPRESS_MS;
    this.#options.onDrop(this.#items().map((el) => this.#options.getId(el)));

    // 从松手位置滑回网格里的最终位置
    if (prefersReducedMotion()) return;
    const finalRect = item.getBoundingClientRect();
    const dx = floatingRect.left - finalRect.left;
    const dy = floatingRect.top - finalRect.top;
    if (!dx && !dy) return;
    item.animate(
      [{ transform: `translate(${dx}px, ${dy}px) ${LIFT}` }, { transform: "none" }],
      { duration: SETTLE_MS, easing: EASING }
    );
  }

  /** 把浮动的元素放回容器（替换占位块；没有占位块时先放到末尾），并清理拖拽痕迹 */
  #land(item, placeholder) {
    if (placeholder) placeholder.replaceWith(item);
    else this.#container.insertBefore(item, this.#tail());
    item.classList.remove("is-dragging");
    for (const property of FLOATING_STYLES) item.style.removeProperty(property);
    for (const el of this.#items()) el.getAnimations().forEach((animation) => animation.cancel());
    document.documentElement.classList.remove("is-dragging");
  }

  // ---------- 占位块定位 ----------

  /** 当前容器里的可排序元素（拖拽中不包含已脱离容器的被拖元素） */
  #items() {
    return [...this.#container.children].filter((el) => el.matches(this.#options.itemSelector));
  }

  /** 排在所有可排序元素之后的第一个元素（例如「添加」按钮）；没有则为 null */
  #tail() {
    const last = this.#items().at(-1);
    let next = last ? last.nextElementSibling : this.#container.firstElementChild;
    if (next && next === this.#state?.placeholder) next = next.nextElementSibling;
    return next;
  }

  /**
   * 指针位置对应「占位块应插到哪个元素之前」。
   * 返回 null 表示排到所有可排序元素之后。
   */
  #findInsertBefore(x, y) {
    const items = this.#items();
    if (!items.length) return null;

    // 网格自动换行：top 接近的元素算同一行
    const rows = [];
    for (const el of items) {
      const rect = el.getBoundingClientRect();
      let row = rows.at(-1);
      if (!row || Math.abs(rect.top - row.top) > Math.max(6, rect.height * 0.4)) {
        row = { top: rect.top, bottom: rect.bottom, cells: [] };
        rows.push(row);
      } else {
        row.top = Math.min(row.top, rect.top);
        row.bottom = Math.max(row.bottom, rect.bottom);
      }
      row.cells.push({ el, centerX: rect.left + rect.width / 2 });
    }

    // 先定行：指针纵向落在哪一行；落在行间空隙时取最近的一行
    const distanceTo = (row) => (y < row.top ? row.top - y : Math.max(0, y - row.bottom));
    const row = rows.reduce((nearest, candidate) => (distanceTo(candidate) < distanceTo(nearest) ? candidate : nearest));

    // 再定列：插到第一个中心点在指针右侧的元素之前；都在左侧则排到该行最后一个之后
    const cell = row.cells.find((candidate) => x < candidate.centerX);
    if (cell) return cell.el;
    const lastInRow = row.cells.at(-1).el;
    return items[items.indexOf(lastInRow) + 1] ?? null;
  }

  #movePlaceholder(beforeEl) {
    const { placeholder } = this.#state;
    const reference = beforeEl ?? this.#tail();
    if (placeholder.nextElementSibling === reference) return;

    // FLIP：记下其余元素移动前的位置，移动占位块后让它们从旧位置滑到新位置
    const items = this.#items();
    const animate = !prefersReducedMotion();
    const before = animate ? new Map(items.map((el) => [el, el.getBoundingClientRect()])) : null;

    this.#container.insertBefore(placeholder, reference);
    if (!animate) return;

    // 先停掉上一轮还没播完的让位动画，再测量终点：起点取的是「看起来在哪」，终点必须是「布局上在哪」
    for (const el of items) el.getAnimations().forEach((animation) => animation.cancel());
    for (const el of items) {
      const from = before.get(el);
      const to = el.getBoundingClientRect();
      const dx = from.left - to.left;
      const dy = from.top - to.top;
      if (!dx && !dy) continue;
      el.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
        { duration: FLIP_MS, easing: EASING }
      );
    }
  }

  #restoreOrder(originalOrder) {
    const tail = this.#tail();
    for (const el of originalOrder) this.#container.insertBefore(el, tail);
  }
}
