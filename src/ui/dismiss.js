/**
 * 浮层的统一「点外面 / 按 Esc 关闭」逻辑。
 * 下拉菜单、右键菜单、外观面板都用它，避免各自往 document 上挂一堆监听。
 *
 *   registerDismissable({
 *     isOpen: () => panel.hidden === false,
 *     contains: (target) => panel.contains(target) || anchor.contains(target),
 *     close: () => { panel.hidden = true; }
 *   });
 */
const layers = new Set();
let listening = false;

function listen() {
  if (listening) return;
  listening = true;

  document.addEventListener("pointerdown", (event) => {
    for (const layer of layers) {
      if (layer.isOpen() && !layer.contains(event.target)) layer.close();
    }
  }, true);

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    for (const layer of layers) {
      if (layer.isOpen()) layer.close();
    }
  });

  // 窗口失焦（切到别的应用 / 点到浏览器地址栏）时也收起浮层
  window.addEventListener("blur", () => {
    for (const layer of layers) {
      if (layer.isOpen()) layer.close();
    }
  });
}

/** @returns 取消注册函数 */
export function registerDismissable(layer) {
  listen();
  layers.add(layer);
  return () => layers.delete(layer);
}
