import { Dialog } from "./dialog.js";

let shared = null;
let settle = null;

function resolvePending(value) {
  const resolve = settle;
  settle = null;
  resolve?.(value);
}

function ensureDialog() {
  if (shared) return shared;
  shared = new Dialog({
    className: "dialog--confirm",
    content: `
      <p class="confirm__message" data-ref="message"></p>
      <div class="dialog__actions">
        <button type="button" class="btn btn--ghost" data-ref="cancel"></button>
        <button type="button" class="btn" data-ref="confirm"></button>
      </div>`
  });
  shared.refs.cancel.addEventListener("click", () => shared.close());
  shared.refs.confirm.addEventListener("click", () => {
    resolvePending(true);
    shared.close();
  });
  // Esc / 点击遮罩 / 取消按钮都会走到 close 事件，统一按「取消」处理
  shared.onClose(() => resolvePending(false));
  return shared;
}

/**
 * 应用内确认框，替代原生 window.confirm。
 * 每次调用时才 showModal，因此总是叠在其它已打开的弹窗之上。
 * @returns {Promise<boolean>} 用户点了确认返回 true
 */
export function confirmDialog({
  title,
  message,
  confirmLabel = "确定",
  cancelLabel = "取消",
  danger = false
}) {
  const dialog = ensureDialog();
  // 理论上模态框不会重入；万一发生，把上一个视为取消
  resolvePending(false);
  dialog.setTitle(title);
  dialog.refs.message.textContent = message;
  dialog.refs.cancel.textContent = cancelLabel;
  dialog.refs.confirm.textContent = confirmLabel;
  dialog.refs.confirm.className = `btn ${danger ? "btn--danger" : "btn--primary"}`;
  return new Promise((resolve) => {
    settle = resolve;
    dialog.open();
  });
}
