import { h } from "../../../lib/dom.js";

/** 唯一的 V1 槽位注册表；插件清单不能提供任意 DOM 选择器。 */
export class SlotRegistry {
  #root;
  #onChange;
  #widgets = new Map();

  constructor(root, { onChange = null } = {}) {
    if (!root) throw new Error("缺少插件槽位");
    this.#root = root;
    this.#onChange = onChange;
  }

  mount(record) {
    const size = record.manifest.contributes.widget.size;
    const existing = this.#widgets.get(record.id);
    if (existing) {
      existing.el.classList.toggle("plugin-widget--half", size === "half");
      existing.el.classList.toggle("plugin-widget--full", size === "full");
      existing.el.dataset.pluginName = record.manifest.name;
      this.syncContainerState();
      return existing.body;
    }
    const el = h("div", {
      class: `plugin-widget plugin-widget--${size}`,
      dataset: {
        pluginId: record.id,
        layoutId: `plugin:${record.id}`,
        pluginName: record.manifest.name
      }
    });
    const body = h("div", { class: "plugin-widget__body" });
    el.append(body);
    this.#widgets.set(record.id, { el, body });
    this.#root.append(el);
    this.syncContainerState();
    this.#onChange?.(this.getWidgetElements());
    return body;
  }

  remove(id) {
    const entry = this.#widgets.get(id);
    if (!entry) return;
    entry.el.remove();
    this.#widgets.delete(id);
    this.syncContainerState();
    this.#onChange?.(this.getWidgetElements());
  }

  syncOrder(records) {
    const desired = [];
    for (const record of records) {
      const entry = this.#widgets.get(record.id);
      if (entry) desired.push(entry.el);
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

  /** 返回当前已挂载的所有插件外层卡片元素 */
  getWidgetElements() {
    return [...this.#widgets.values()].map(({ el }) => el);
  }

  /**
   * 同步插件槽位容器状态：
   * 仅当 0 个启用插件时隐藏容器；若全部插件均已切换为 free 定位，则标出 data-all-free="true" 避免占位，
   * 绝不在此情况下设 hidden（否则子插件会被 [hidden] 隐藏）。
   */
  syncContainerState() {
    const widgets = this.getWidgetElements();
    const count = widgets.length;
    this.#root.hidden = count === 0;
    if (count > 0 && widgets.every((el) => el.dataset.layoutMode === "free")) {
      this.#root.dataset.allFree = "true";
    } else {
      delete this.#root.dataset.allFree;
    }
  }

  clear() {
    for (const id of [...this.#widgets.keys()]) this.remove(id);
  }
}
