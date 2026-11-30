import { h } from "../../../lib/dom.js";

/** 唯一的 V1 槽位注册表；插件清单不能提供任意 DOM 选择器。 */
export class SlotRegistry {
  #root;
  #widgets = new Map();

  constructor(root) {
    if (!root) throw new Error("缺少插件槽位");
    this.#root = root;
  }

  mount(record) {
    const existing = this.#widgets.get(record.id);
    if (existing) return existing;
    const el = h("div", {
      class: `plugin-widget plugin-widget--${record.manifest.contributes.widget.size}`,
      dataset: { pluginId: record.id }
    });
    this.#widgets.set(record.id, el);
    this.#root.append(el);
    this.#root.hidden = false;
    return el;
  }

  remove(id) {
    const el = this.#widgets.get(id);
    if (!el) return;
    el.remove();
    this.#widgets.delete(id);
    if (!this.#widgets.size) this.#root.hidden = true;
  }

  syncOrder(records) {
    const desired = [];
    for (const record of records) {
      const el = this.#widgets.get(record.id);
      if (el) desired.push(el);
    }
    for (let i = 0; i < desired.length; i += 1) {
      const el = desired[i];
      const current = this.#root.children[i];
      if (current === el) continue;
      if (typeof this.#root.moveBefore === "function") {
        this.#root.moveBefore(el, current ?? null);
      } else {
        this.#root.insertBefore(el, current ?? null);
      }
    }
  }

  clear() {
    for (const id of [...this.#widgets.keys()]) this.remove(id);
  }
}
