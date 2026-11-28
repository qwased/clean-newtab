import { collectRefs, h } from "../lib/dom.js";
import { hydrateIcons } from "./icons.js";

/**
 * 弹窗栈：按打开顺序记录当前打开着的 <dialog>。
 *
 * 模态弹窗打开时，弹窗之外的所有元素都不可交互（inert）。需要在弹窗之上显示、
 * 又要能点击的东西（提示条）必须挂到最上层的弹窗里面 —— 它们通过这里得知该挂到哪。
 */
const stack = [];
const stackListeners = new Set();

/** 当前最上层的弹窗元素；没有弹窗打开时返回 null */
export function topmostDialog() {
  return stack.at(-1) ?? null;
}

/** 弹窗打开或关闭后回调 */
export function onDialogStackChange(listener) {
  stackListeners.add(listener);
}

function updateStack(el, isOpen) {
  const index = stack.indexOf(el);
  if (isOpen === (index !== -1)) return;
  if (isOpen) stack.push(el);
  else stack.splice(index, 1);
  for (const listener of stackListeners) listener();
}

/**
 * 模态弹窗外壳：标题栏 + 关闭按钮 + 内容区，基于原生 <dialog>。
 * 功能模块通过「组合」使用它，只需提供内容模板：
 *
 *   const dialog = new Dialog({ title: "标题", content: `<p data-ref="msg"></p>` });
 *   dialog.refs.msg.textContent = "你好";
 *   dialog.open();
 *
 * content 必须是代码里写死的静态模板；用户数据一律通过 textContent 写入。
 * 原生 <dialog> 自带 Esc 关闭、焦点圈定和顶层渲染，这里只补上「点击遮罩关闭」。
 */
export class Dialog {
  constructor({ title = "", content = "", className = "" }) {
    this.el = h("dialog", { class: `dialog ${className}`.trim() });
    this.el.innerHTML = `
      <div class="dialog__panel">
        <header class="dialog__header">
          <h2 class="dialog__title" data-ref="dialogTitle"></h2>
          <button type="button" class="icon-btn icon-btn--plain" data-ref="dialogClose" aria-label="关闭">
            <i data-icon="x"></i>
          </button>
        </header>
        <div class="dialog__body">${content}</div>
      </div>`;
    hydrateIcons(this.el);
    /** 模板里所有带 data-ref 的元素 */
    this.refs = collectRefs(this.el);
    this.setTitle(title);
    this.refs.dialogClose.addEventListener("click", () => this.close());
    // Esc 关闭不经过 close() 方法，靠 close 事件兜底出栈
    this.el.addEventListener("close", () => updateStack(this.el, false));
    this.#closeOnBackdropClick();
    document.body.append(this.el);
  }

  get isOpen() {
    return this.el.open;
  }

  setTitle(title) {
    this.refs.dialogTitle.textContent = title;
  }

  open() {
    if (this.el.open) return;
    this.el.showModal();
    updateStack(this.el, true);
  }

  close() {
    if (!this.el.open) return;
    this.el.close();
    // close 事件是异步派发的；这里同步出栈，保证「关弹窗后立刻弹提示」能挂对位置
    updateStack(this.el, false);
  }

  /** 弹窗关闭后回调（无论是按钮、Esc 还是点击遮罩） */
  onClose(listener) {
    this.el.addEventListener("close", listener);
  }

  #closeOnBackdropClick() {
    // 按下和抬起都落在遮罩上才算点击遮罩：
    // 避免在输入框里拖选文字、松手时滑到弹窗外被误关
    let pressedOnBackdrop = false;
    this.el.addEventListener("pointerdown", (event) => {
      pressedOnBackdrop = event.target === this.el;
    });
    this.el.addEventListener("click", (event) => {
      if (event.target === this.el && pressedOnBackdrop) this.close();
      pressedOnBackdrop = false;
    });
  }
}
