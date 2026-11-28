import { h } from "../lib/dom.js";
import { onDialogStackChange, topmostDialog } from "./dialog.js";
import { icon } from "./icons.js";

/**
 * 底部提示条，同一时间只显示一条。
 *
 *   toast.show("已删除", { duration: 10000, action: { label: "撤销", run: undo } });
 *
 * - action：可选的操作按钮（典型用法是「撤销」）
 * - onClose：提示条消失时回调（超时、手动关闭或被下一条提示顶掉）
 *
 * 用 Popover API 渲染到顶层，所以不会被弹窗遮罩盖住。
 * 但模态弹窗之外的元素不可点击，因此有弹窗时提示条会挂到最上层的弹窗里面，
 * 弹窗开合时自动改挂（见 ui/dialog.js 的弹窗栈）。
 */
export class Toast {
  #el;
  #message;
  #actionBtn;
  #visible = false;
  #timer = null;
  #onClose = null;
  #onAction = null;

  constructor() {
    this.#message = h("span", { class: "toast__message" });
    this.#actionBtn = h("button", { type: "button", class: "toast__action", hidden: true });
    const closeBtn = h("button", { type: "button", class: "toast__close", "aria-label": "关闭提示" }, icon("x", 14));
    this.#el = h("div", { class: "toast", role: "status", popover: "manual" }, this.#message, this.#actionBtn, closeBtn);

    this.#actionBtn.addEventListener("click", () => {
      const run = this.#onAction;
      // 先收起当前提示，否则操作里弹出的新提示会被立刻隐藏
      this.hide();
      run?.();
    });
    closeBtn.addEventListener("click", () => this.hide());
    onDialogStackChange(() => {
      if (this.#visible) this.#mount();
    });
  }

  get isVisible() {
    return this.#visible;
  }

  show(message, { duration = 3000, action = null, onClose = null } = {}) {
    this.hide();
    this.#message.textContent = message;
    this.#actionBtn.hidden = !action;
    this.#actionBtn.textContent = action ? action.label : "";
    this.#onAction = action ? action.run : null;
    this.#onClose = onClose;
    this.#visible = true;
    this.#mount();
    this.#timer = setTimeout(() => this.hide(), duration);
  }

  hide() {
    if (!this.#visible) return;
    this.#visible = false;
    clearTimeout(this.#timer);
    this.#timer = null;
    if (this.#el.matches(":popover-open")) this.#el.hidePopover();
    this.#onAction = null;
    const onClose = this.#onClose;
    this.#onClose = null;
    onClose?.();
  }

  /** 挂到最上层弹窗（没有弹窗则挂到 body）并显示 */
  #mount() {
    const host = topmostDialog() ?? document.body;
    // 移动节点会让 popover 自动关闭，下面再重新打开，它就排到了顶层的最上面
    if (this.#el.parentNode !== host) host.append(this.#el);
    if (!this.#el.matches(":popover-open")) this.#el.showPopover();
  }
}
