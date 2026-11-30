import { h } from "../lib/dom.js";
import { registerDismissable } from "./dismiss.js";
import { icon } from "./icons.js";

const VIEWPORT_MARGIN = 10;

/**
 * 通用右键菜单。
 *
 *   menu.open(event.clientX, event.clientY, [
 *     { label: "编辑", icon: "edit", onSelect: () => {} },
 *     "divider",
 *     { label: "删除", icon: "trash", danger: true, onSelect: () => {} }
 *   ]);
 */
export class ContextMenu {
  #el;
  #abort = new AbortController();
  #unsubDismiss;

  constructor() {
    const { signal } = this.#abort;
    this.#el = h("div", { class: "menu menu--context", role: "menu", hidden: true });
    document.body.append(this.#el);
    this.#unsubDismiss = registerDismissable({
      isOpen: () => !this.#el.hidden,
      contains: (target) => this.#el.contains(target),
      close: () => this.close()
    });
    // 页面滚动或窗口尺寸变化后坐标已失效，直接收起
    window.addEventListener("resize", () => this.close(), { signal });
    window.addEventListener("scroll", () => this.close(), { capture: true, signal });
  }

  open(x, y, items) {
    this.#el.replaceChildren(...items.map((item) => this.#createItem(item)));

    // 先显示再测量真实尺寸，保证菜单不会溢出视口
    this.#el.hidden = false;
    const { width, height } = this.#el.getBoundingClientRect();
    const maxX = window.innerWidth - width - VIEWPORT_MARGIN;
    const maxY = window.innerHeight - height - VIEWPORT_MARGIN;
    this.#el.style.left = `${Math.max(VIEWPORT_MARGIN, Math.min(x, maxX))}px`;
    this.#el.style.top = `${Math.max(VIEWPORT_MARGIN, Math.min(y, maxY))}px`;
  }

  close() {
    this.#el.hidden = true;
    this.#el.replaceChildren();
  }

  dispose() {
    this.close();
    this.#abort.abort();
    this.#unsubDismiss?.();
    this.#unsubDismiss = null;
    this.#el.remove();
  }

  #createItem(item) {
    if (item === "divider") return h("div", { class: "menu__divider", role: "separator" });
    return h(
      "button",
      {
        type: "button",
        role: "menuitem",
        class: `menu__item${item.danger ? " menu__item--danger" : ""}`,
        onClick: () => {
          this.close();
          item.onSelect();
        }
      },
      item.icon ? icon(item.icon, 16) : null,
      h("span", { text: item.label })
    );
  }
}
