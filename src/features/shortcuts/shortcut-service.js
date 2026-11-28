import { Emitter } from "../../core/emitter.js";
import {
  DEFAULT_SHORTCUTS,
  createShortcutId,
  reorderByIds,
  restoreRemoved,
  sanitizeShortcuts
} from "./shortcut-model.js";

const KEY = "shortcuts";

/**
 * 快捷方式服务：列表的唯一数据入口。列表按「不可变」方式更新，每次修改都换一个新数组。
 *
 * 事件：change -> { external: boolean }
 *   external 为 true 表示改动来自其它标签页（进行中的拖拽、待撤销的删除都应作废）
 */
export class ShortcutService extends Emitter {
  #store;

  constructor(store) {
    super();
    this.#store = store;
    store.define(KEY, { fallback: DEFAULT_SHORTCUTS, sanitize: sanitizeShortcuts });
    store.onExternalChange(KEY, () => this.emit("change", { external: true }));
  }

  /** @returns {{ id: string, name: string, url: string }[]} */
  get list() {
    return this.#store.get(KEY);
  }

  find(id) {
    return this.list.find((item) => item.id === id) || null;
  }

  add({ name, url }) {
    const item = { id: createShortcutId(this.list.map((entry) => entry.id)), name, url };
    this.#commit([...this.list, item]);
    return item;
  }

  /** @returns 修改前的条目（供撤销）；条目已不存在时返回 null */
  update(id, { name, url }) {
    const previous = this.find(id);
    if (!previous) return null;
    this.#commit(this.list.map((item) => (item.id === id ? { id, name, url } : item)));
    return previous;
  }

  /** @returns 删除记录 { item, anchorId, index }，交给 restore() 可原位恢复；不存在时返回 null */
  remove(id) {
    const index = this.list.findIndex((item) => item.id === id);
    if (index === -1) return null;
    const record = {
      item: this.list[index],
      anchorId: index > 0 ? this.list[index - 1].id : null,
      index
    };
    this.#commit(this.list.filter((item) => item.id !== id));
    return record;
  }

  /** 撤销一批删除 */
  restore(records) {
    this.#commit(restoreRemoved(this.list, records));
  }

  /** 按 id 顺序重排，返回顺序是否真的变了 */
  reorder(ids) {
    const next = reorderByIds(this.list, ids);
    if (!next) return false;
    this.#commit(next);
    return true;
  }

  // ---------- 备份参与者（见 features/backup/backup-service.js） ----------

  exportData() {
    return { shortcuts: this.list };
  }

  /** 导入前校验：没有任何有效快捷方式的文件视为无效备份 */
  validateImport(data) {
    if (!Array.isArray(data.shortcuts)) return "备份文件中未找到快捷方式数据";
    if (sanitizeShortcuts(data.shortcuts).length === 0) return "文件中没有有效的快捷方式";
    return null;
  }

  async importData(data) {
    await this.#commit(sanitizeShortcuts(data.shortcuts), { external: true });
  }

  async reset() {
    await this.#commit(sanitizeShortcuts(DEFAULT_SHORTCUTS), { external: true });
  }

  #commit(list, { external = false } = {}) {
    const write = this.#store.set(KEY, list);
    this.emit("change", { external });
    return write;
  }
}
