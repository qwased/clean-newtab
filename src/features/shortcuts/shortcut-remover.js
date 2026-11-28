const UNDO_WINDOW_MS = 10000;

/**
 * 可撤销的删除。
 *
 * 连续删除会攒成一批，一次「撤销」整批恢复：
 * - 整理模式下（beginRound 与 endRound 之间），一整轮删除共用一个批次，提示条消失了也不清
 * - 其它时候，批次的寿命等于撤销提示条的寿命
 */
export class ShortcutRemover {
  #shortcuts;
  #toast;
  /** 当前批次的删除记录；没有待撤销的删除时为 null */
  #batch = null;
  #inRound = false;
  /** 带「撤销」的提示条是否还显示着 */
  #undoVisible = false;

  /**
   * @param {{
   *   shortcuts: import("./shortcut-service.js").ShortcutService,
   *   toast: import("../../ui/toast.js").Toast
   * }} deps
   */
  constructor({ shortcuts, toast }) {
    this.#shortcuts = shortcuts;
    this.#toast = toast;
  }

  remove(id) {
    const record = this.#shortcuts.remove(id);
    if (!record) return;

    const batch = this.#batch ?? [];
    batch.push(record);
    const message = batch.length === 1
      ? `已删除「${record.item.name}」`
      : `已删除 ${batch.length} 个快捷方式`;

    this.#toast.show(message, {
      duration: UNDO_WINDOW_MS,
      action: { label: "撤销", run: () => this.#undo(batch) },
      onClose: () => {
        this.#undoVisible = false;
        if (!this.#inRound && this.#batch === batch) this.#batch = null;
      }
    });
    // show() 会先关掉上一条提示并触发它的 onClose（把批次清掉），所以要在这之后再赋值
    this.#batch = batch;
    this.#undoVisible = true;
  }

  /** 进入整理模式：开始新的一轮 */
  beginRound() {
    this.#inRound = true;
    this.#batch = null;
  }

  /** 退出整理模式：撤销提示还在就让它继续有效，否则这一轮到此为止 */
  endRound() {
    this.#inRound = false;
    if (!this.#undoVisible) this.#batch = null;
  }

  /** 列表被其它标签页整体改动：旧的删除记录不能再叠加到新数据上 */
  discard() {
    if (!this.#batch) return;
    this.#batch = null;
    if (this.#undoVisible) this.#toast.hide();
  }

  #undo(batch) {
    if (this.#batch === batch) this.#batch = null;
    this.#shortcuts.restore(batch);
    this.#toast.show(batch.length === 1
      ? `已恢复「${batch[0].item.name}」`
      : `已恢复 ${batch.length} 个快捷方式`);
  }
}
