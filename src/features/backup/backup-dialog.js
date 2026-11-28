import { h } from "../../lib/dom.js";
import { confirmDialog } from "../../ui/confirm.js";
import { Dialog } from "../../ui/dialog.js";

const TEMPLATE = `
  <p class="hint">
    所有配置都只保存在这台电脑的浏览器里。可以把快捷方式、搜索引擎和外观设置导出成一个文件，
    换电脑或重装浏览器后再导入。
  </p>
  <div class="action-list">
    <button type="button" class="btn btn--outline" data-ref="exportBtn">
      <i data-icon="download" data-size="16"></i><span>导出配置</span>
    </button>
    <button type="button" class="btn btn--outline" data-ref="importBtn">
      <i data-icon="upload" data-size="16"></i><span>导入配置</span>
    </button>
    <input type="file" accept=".json,application/json" data-ref="fileInput" hidden>
  </div>
  <p class="form-error" data-ref="error" role="alert" hidden></p>
  <div class="dialog__divider"></div>
  <button type="button" class="btn btn--danger-ghost" data-ref="resetBtn">恢复默认设置</button>`;

/** 备份弹窗：导出、导入、恢复默认。 */
export class BackupDialog {
  #backup;
  #toast;
  #dialog;

  /**
   * @param {{
   *   backup: import("./backup-service.js").BackupService,
   *   toast: import("../../ui/toast.js").Toast
   * }} deps
   */
  constructor({ backup, toast }) {
    this.#backup = backup;
    this.#toast = toast;
    this.#dialog = new Dialog({ title: "备份与恢复", content: TEMPLATE });

    const { exportBtn, importBtn, fileInput, resetBtn } = this.#dialog.refs;
    exportBtn.addEventListener("click", () => this.#export());
    importBtn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => this.#import(fileInput.files[0]));
    resetBtn.addEventListener("click", () => this.#reset());
  }

  open() {
    this.#setError("");
    this.#dialog.open();
  }

  #export() {
    const json = JSON.stringify(this.#backup.export(), null, 2);
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const link = h("a", { href: url, download: `newtab-backup-${new Date().toISOString().slice(0, 10)}.json` });
    link.click();
    // 立即释放在部分 Chromium 版本上会让下载失败，延后一点
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.#toast.show("备份文件已下载");
  }

  async #import(file) {
    const { fileInput } = this.#dialog.refs;
    // 清空选择，否则下次选同一个文件不会触发 change
    fileInput.value = "";
    if (!file) return;

    const result = await this.#backup.import(await file.text());
    if (!result.ok) {
      this.#setError(`导入失败：${result.error}`);
      return;
    }
    this.#dialog.close();
    this.#toast.show("配置已导入");
  }

  async #reset() {
    const confirmed = await confirmDialog({
      title: "恢复默认设置",
      message: "快捷方式、搜索引擎、外观和壁纸设置都会回到初始状态，无法撤销。建议先导出一份备份。"
        + "已下载的壁纸文件会保留，可以在壁纸面板里清理。",
      confirmLabel: "恢复默认",
      danger: true
    });
    if (!confirmed) return;
    await this.#backup.reset();
    this.#dialog.close();
    this.#toast.show("已恢复默认设置");
  }

  #setError(message) {
    const { error } = this.#dialog.refs;
    error.textContent = message;
    error.hidden = !message;
  }
}
