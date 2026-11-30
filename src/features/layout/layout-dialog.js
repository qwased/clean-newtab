import { Dialog } from "../../ui/dialog.js";
import { LayoutSettingsPanel } from "./layout-settings-panel.js";

/**
 * 模块与布局设置弹窗（回退兼容层）：
 * 正常优先打开独立弹出窗口 layout-settings.html；仅在非扩展环境下独立窗口被浏览器拦截时作为降级使用。
 */
export class LayoutDialog {
  #dialog;
  #panel;

  /**
   * @param {{
   *   layout: any,
   *   plugins?: any,
   *   toast?: import("../../ui/toast.js").Toast | null
   * }} deps
   */
  constructor({ layout, plugins = null, toast = null }) {
    this.#dialog = new Dialog({
      title: "模块与布局设置",
      className: "dialog--layout",
      content: `<div data-ref="mount"></div>`
    });
    this.#panel = new LayoutSettingsPanel({
      sectionsContainer: this.#dialog.refs.mount,
      layout,
      plugins,
      toast,
      onDone: () => this.#dialog.close()
    });
    this.#panel.setActive(false);
    this.#dialog.onClose(() => {
      this.#panel.setActive(false);
      this.#panel.clearFocus();
    });
  }

  /** 打开设置弹窗，可选定位并高亮指定模块分区（clock | search | shortcuts | plugins） */
  open(focusModuleId = null) {
    this.#panel.setActive(true);
    this.#panel.render();
    this.#dialog.open();
    this.#panel.focusSection(focusModuleId);
  }
}
