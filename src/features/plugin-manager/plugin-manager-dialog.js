import { h } from "../../lib/dom.js";
import { toUserMessage } from "../../lib/errors.js";
import { confirmDialog } from "../../ui/confirm.js";
import { Dialog } from "../../ui/dialog.js";
import { icon } from "../../ui/icons.js";
import {
  PLUGIN_LIMITS,
  parsePluginPackage,
  serializePluginPackage
} from "./plugin-model.js";

const MANAGER_TEMPLATE = `
  <div class="plugin-manager__toolbar">
    <label class="switch plugin-manager__global">
      <input type="checkbox" data-ref="globalEnabled">
      <span class="switch__track" aria-hidden="true"></span>
      <span>启用插件系统</span>
    </label>
    <div class="plugin-manager__actions">
      <button type="button" class="btn btn--outline" data-ref="newBtn">
        <i data-icon="plus" data-size="16"></i><span>新建插件</span>
      </button>
      <button type="button" class="btn btn--primary" data-ref="importBtn">
        <i data-icon="upload" data-size="16"></i><span>导入插件</span>
      </button>
      <input type="file" accept=".cnp.json,.json,application/json" data-ref="fileInput" hidden>
    </div>
  </div>
  <p class="hint">关闭全局开关会暂停全部插件，但保留各插件的启用状态。本地插件仍需复核源码与权限，不代表已经过安全审核。</p>
  <p class="form-error" data-ref="error" role="alert" hidden></p>
  <ul class="plugin-rows" data-ref="rows"></ul>
  <div class="plugin-manager__empty" data-ref="empty" hidden>
    <p>还没有安装插件</p>
    <p class="hint">可以从空白草稿新建，或导入本地 .cnp.json 文件。</p>
  </div>`;

const UNINSTALL_TEMPLATE = `
  <p class="confirm__message" data-ref="uninstallMessage"></p>
  <label class="plugin-uninstall__data">
    <input type="checkbox" data-ref="deleteData">
    <span>同时删除设置和私有数据</span>
  </label>
  <p class="hint">默认保留设置和私有数据，相同 ID 重装后可继续使用。勾选删除后无法撤销。</p>
  <div class="dialog__actions">
    <button type="button" class="btn btn--ghost" data-ref="uninstallCancel">取消</button>
    <button type="button" class="btn btn--danger" data-ref="uninstallConfirm">确认卸载</button>
  </div>`;

const SETTINGS_TEMPLATE = `
  <form class="plugin-settings" data-ref="settingsForm" novalidate>
    <div class="plugin-settings__fields" data-ref="settingsFields"></div>
    <p class="form-error" data-ref="settingsError" role="alert" hidden></p>
    <div class="dialog__actions">
      <button type="button" class="btn btn--ghost" data-ref="settingsCancel">取消</button>
      <button type="submit" class="btn btn--primary" data-ref="settingsSave">保存设置</button>
    </div>
  </form>`;

const STATUS = {
  idle: { label: "已停用", tone: "neutral" },
  disabled: { label: "已停用", tone: "neutral" },
  paused: { label: "全局暂停", tone: "neutral" },
  starting: { label: "启动中", tone: "pending" },
  running: { label: "运行中", tone: "running" },
  stopping: { label: "停用中", tone: "pending" },
  error: { label: "错误", tone: "error" },
  uninstalled: { label: "已卸载", tone: "neutral" }
};

function safeFilename(id) {
  const value = String(id).replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^\.+/, "").slice(0, 100);
  return value || "plugin";
}

/** 自定义插件管理器：安装、启停、编辑、设置、导出、回滚和卸载。 */
export class PluginManagerDialog {
  #plugins;
  #pluginHost;
  #toast;
  #editor = null;
  #editorPromise = null;
  #dialog;
  #uninstallDialog = null;
  #settingsDialog = null;
  #uninstallResolve = null;
  #settingsId = null;
  #settingsSession = 0;

  /**
   * @param {{
   *   plugins: import("./plugin-service.js").PluginService,
   *   pluginHost: import("./runtime/plugin-host.js").PluginHost,
   *   toast: import("../../ui/toast.js").Toast,
   *   editor?: any
   * }} deps
   */
  constructor({ plugins, pluginHost, toast, editor = null }) {
    this.#plugins = plugins;
    this.#pluginHost = pluginHost;
    this.#toast = toast;
    this.#editor = editor;
    this.#dialog = new Dialog({
      title: "自定义插件",
      className: "dialog--plugins",
      content: MANAGER_TEMPLATE
    });
    this.#bind();
    plugins.on("change", () => {
      if (this.#dialog.isOpen) this.#render();
    });
    pluginHost.on("status", () => {
      if (this.#dialog.isOpen) this.#render();
    });
  }

  open() {
    this.#setError("");
    this.#render();
    this.#dialog.open();
  }

  async #getEditor() {
    if (this.#editor) return this.#editor;
    if (!this.#editorPromise) {
      this.#editorPromise = import("./plugin-editor-dialog.js").then(({ PluginEditorDialog }) => {
        this.#editor = new PluginEditorDialog({
          plugins: this.#plugins,
          pluginHost: this.#pluginHost,
          toast: this.#toast,
          onSaved: () => {
            if (this.#dialog.isOpen) this.#render();
          }
        });
        return this.#editor;
      });
    }
    return this.#editorPromise;
  }

  #ensureUninstallDialog() {
    if (this.#uninstallDialog) return this.#uninstallDialog;
    const dialog = new Dialog({
      title: "卸载插件",
      className: "dialog--confirm dialog--plugin-uninstall",
      content: UNINSTALL_TEMPLATE
    });
    const refs = dialog.refs;
    refs.uninstallCancel.addEventListener("click", () => dialog.close());
    refs.uninstallConfirm.addEventListener("click", () => {
      this.#resolveUninstall({ confirmed: true, deleteData: refs.deleteData.checked });
      dialog.close();
    });
    dialog.onClose(() => {
      this.#resolveUninstall({ confirmed: false, deleteData: false });
    });
    this.#uninstallDialog = dialog;
    return dialog;
  }

  #ensureSettingsDialog() {
    if (this.#settingsDialog) return this.#settingsDialog;
    const dialog = new Dialog({
      title: "插件设置",
      className: "dialog--plugin-settings",
      content: SETTINGS_TEMPLATE
    });
    const refs = dialog.refs;
    refs.settingsCancel.addEventListener("click", () => dialog.close());
    refs.settingsForm.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.#saveSettings();
    });
    dialog.onClose(() => {
      this.#settingsSession += 1;
      this.#settingsId = null;
      refs.settingsSave.disabled = false;
      refs.settingsFields.replaceChildren();
    });
    this.#settingsDialog = dialog;
    return dialog;
  }

  #bind() {
    const refs = this.#dialog.refs;
    refs.newBtn.addEventListener("click", () => {
      void this.#getEditor().then((editor) => editor.openForNew());
    });
    refs.importBtn.addEventListener("click", () => refs.fileInput.click());
    refs.fileInput.addEventListener("change", () => void this.#import(refs.fileInput.files?.[0]));
    refs.globalEnabled.addEventListener("change", () => void this.#setGlobalEnabled(refs.globalEnabled.checked));

    refs.rows.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;
      const { action, id } = button.dataset;
      if (action === "edit") void this.#getEditor().then((editor) => editor.openForEdit(id));
      else if (action === "settings") this.#openSettings(id);
      else if (action === "export") void this.#export(id, button);
      else if (action === "rollback") void this.#rollback(id, button);
      else if (action === "uninstall") void this.#uninstall(id, button);
    });
    refs.rows.addEventListener("change", (event) => {
      const input = event.target.closest('input[data-action="toggle"]');
      if (input) void this.#setEnabled(input.dataset.id, input.checked, input);
    });
    this.#dialog.onClose(() => {
      refs.rows.replaceChildren();
    });
  }

  #render() {
    const refs = this.#dialog.refs;
    const list = this.#plugins.list;
    refs.globalEnabled.checked = this.#plugins.globalEnabled;
    refs.rows.replaceChildren(...list.map((record) => this.#createRow(record)));
    refs.empty.hidden = list.length > 0;
  }

  #createRow(record) {
    const { manifest } = record;
    const state = this.#pluginHost.statusFor(record.id);
    const status = STATUS[state.status] ?? { label: "未知状态", tone: "neutral" };
    const actionButton = (action, iconName, label, danger = false) => h(
      "button",
      {
        type: "button",
        class: `icon-btn icon-btn--plain icon-btn--sm${danger ? " icon-btn--danger" : ""}`,
        dataset: { action, id: record.id },
        title: label,
        "aria-label": `${label}「${manifest.name}」`
      },
      icon(iconName, 16)
    );
    return h(
      "li",
      { class: "plugin-row", dataset: { pluginId: record.id } },
      h(
        "div",
        { class: "plugin-row__main" },
        h("span", { class: "plugin-row__badge", "aria-hidden": "true" }, icon("puzzle", 18)),
        h(
          "div",
          { class: "plugin-row__info" },
          h(
            "div",
            { class: "plugin-row__title" },
            h("span", { class: "plugin-row__name", text: manifest.name, title: manifest.name }),
            h("span", { class: "tag plugin-row__version", text: `v${manifest.version}` }),
            h("span", {
              class: `tag plugin-row__status plugin-row__status--${status.tone}`,
              text: status.label
            })
          ),
          h("p", { class: "plugin-row__id", text: manifest.id, title: manifest.id }),
          h("p", {
            class: "plugin-row__description",
            text: manifest.description,
            title: manifest.description,
            hidden: !manifest.description
          })
        )
      ),
      h(
        "div",
        { class: "plugin-row__controls" },
        h(
          "label",
          { class: "switch plugin-row__enable" },
          h("input", {
            type: "checkbox",
            checked: record.enabled,
            dataset: { action: "toggle", id: record.id },
            "aria-label": `${record.enabled ? "停用" : "启用"}「${manifest.name}」`
          }),
          h("span", { class: "switch__track", "aria-hidden": "true" }),
          h("span", { text: "启用" })
        ),
        h(
          "div",
          { class: "plugin-row__buttons" },
          actionButton("edit", "edit", "编辑"),
          manifest.settings.length ? actionButton("settings", "sliders", "设置") : null,
          actionButton("export", "download", "导出"),
          record.previousContentHash ? actionButton("rollback", "undo", "回滚到上一版本") : null,
          actionButton("uninstall", "trash", "卸载", true)
        )
      ),
      h("p", {
        class: "plugin-row__error",
        text: state.error ? `运行错误：${state.error}` : "",
        role: "alert",
        hidden: !state.error
      })
    );
  }

  async #setGlobalEnabled(enabled) {
    const input = this.#dialog.refs.globalEnabled;
    input.disabled = true;
    try {
      await this.#plugins.setGlobalEnabled(enabled);
      this.#toast.show(enabled ? "已恢复插件系统" : "已暂停全部插件");
    } catch (error) {
      input.checked = this.#plugins.globalEnabled;
      this.#toast.show(toUserMessage(error, { fallback: "全局插件状态保存失败" }));
    } finally {
      input.disabled = false;
    }
  }

  async #setEnabled(id, enabled, input) {
    input.disabled = true;
    try {
      const result = await this.#plugins.setEnabled(id, enabled);
      if (!result.ok) {
        input.checked = this.#plugins.find(id)?.enabled ?? !enabled;
        this.#toast.show(result.error);
        return;
      }
      const record = this.#plugins.find(id);
      this.#toast.show(`${enabled ? "已启用" : "已停用"}「${record?.manifest.name ?? id}」`);
    } catch (error) {
      input.checked = this.#plugins.find(id)?.enabled ?? !enabled;
      this.#toast.show(toUserMessage(error, { fallback: "插件启停状态保存失败" }));
    } finally {
      if (input.isConnected) input.disabled = false;
    }
  }

  async #import(file) {
    const { fileInput } = this.#dialog.refs;
    fileInput.value = "";
    if (!file) return;
    if (file.size > PLUGIN_LIMITS.packageBytes) {
      this.#setError("导入失败：插件包超过 512 KiB");
      return;
    }
    let text;
    try {
      text = await file.text();
    } catch (error) {
      this.#setError(toUserMessage(error, { fallback: "导入失败：无法读取所选文件" }));
      return;
    }
    const result = parsePluginPackage(text);
    if (!result.ok) {
      this.#setError(`导入失败：${result.error}`);
      return;
    }
    this.#setError("");
    if (this.#dialog.isOpen) {
      const editor = await this.#getEditor();
      if (this.#dialog.isOpen) editor.openForImport(result.value);
    }
  }

  async #export(id, button) {
    button.disabled = true;
    try {
      const pkg = await this.#plugins.packageFor(id);
      const json = serializePluginPackage(pkg);
      const url = URL.createObjectURL(new Blob([json], { type: "application/json;charset=utf-8" }));
      const link = h("a", {
        href: url,
        download: `${safeFilename(pkg.manifest.id)}.cnp.json`
      });
      try {
        link.click();
      } finally {
        // 延迟释放，避免部分 Chromium 版本尚未开始下载就撤销 URL。
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      this.#toast.show(`已导出「${pkg.manifest.name}」`);
    } catch (error) {
      this.#toast.show(toUserMessage(error, { fallback: "插件导出失败" }));
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  }

  async #rollback(id, button) {
    const record = this.#plugins.find(id);
    if (!record?.previousContentHash) {
      this.#toast.show("没有可回滚的旧版本");
      return;
    }
    const confirmed = await confirmDialog({
      title: "回滚插件",
      message: `将恢复「${record.manifest.name}」的上一个源码版本并停用插件。当前版本会保留，可再次回滚切换。`,
      confirmLabel: "确认回滚"
    });
    if (!confirmed) return;
    button.disabled = true;
    try {
      const result = await this.#plugins.rollback(id);
      this.#toast.show(result.ok ? "已回滚到上一版本，请检查后手动启用" : result.error);
    } catch (error) {
      this.#toast.show(toUserMessage(error, { fallback: "插件回滚失败" }));
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  }

  #askUninstall(record) {
    this.#resolveUninstall({ confirmed: false, deleteData: false });
    const dialog = this.#ensureUninstallDialog();
    const refs = dialog.refs;
    dialog.setTitle(`卸载「${record.manifest.name}」`);
    refs.uninstallMessage.textContent = `将删除「${record.manifest.name}」（${record.id}）的源码、注册信息和授权，并停止运行。`;
    refs.deleteData.checked = false;
    return new Promise((resolve) => {
      this.#uninstallResolve = resolve;
      dialog.open();
    });
  }

  #resolveUninstall(value) {
    const resolve = this.#uninstallResolve;
    this.#uninstallResolve = null;
    resolve?.(value);
  }

  async #uninstall(id, button) {
    const record = this.#plugins.find(id);
    if (!record) {
      this.#toast.show("插件已卸载");
      return;
    }
    const choice = await this.#askUninstall(record);
    if (!choice.confirmed) return;
    button.disabled = true;
    try {
      const result = await this.#plugins.uninstall(id, { deleteData: choice.deleteData });
      if (!result.ok) this.#toast.show(result.error);
      else this.#toast.show(choice.deleteData ? "已卸载插件，并删除设置和私有数据" : "已卸载插件，设置和私有数据已保留");
    } catch (error) {
      this.#toast.show(toUserMessage(error, { fallback: "插件卸载失败" }));
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  }

  #openSettings(id) {
    const record = this.#plugins.find(id);
    if (!record?.manifest.settings.length) return;
    const dialog = this.#ensureSettingsDialog();
    const refs = dialog.refs;
    this.#settingsId = id;
    this.#settingsSession += 1;
    dialog.setTitle(`设置 · ${record.manifest.name}`);
    const values = this.#plugins.settingsFor(id);
    refs.settingsFields.replaceChildren(...record.manifest.settings.map((field) => (
      this.#createSettingField(field, values[field.key])
    )));
    refs.settingsSave.disabled = false;
    this.#setSettingsError("");
    dialog.open();
  }

  #createSettingField(field, value) {
    const inputId = `plugin-setting-${field.key}`;
    if (field.type === "boolean") {
      return h(
        "div",
        { class: "plugin-setting plugin-setting--boolean" },
        h(
          "label",
          { class: "switch" },
          h("input", {
            type: "checkbox",
            checked: value === true,
            dataset: { settingKey: field.key },
            "aria-label": field.title
          }),
          h("span", { class: "switch__track", "aria-hidden": "true" }),
          h("span", { text: field.title })
        )
      );
    }

    let control;
    if (field.type === "select") {
      control = h(
        "select",
        { class: "select", id: inputId, dataset: { settingKey: field.key } },
        field.options.map((option) => h("option", { value: option.value, text: option.label }))
      );
      control.value = value;
    } else if (field.type === "number") {
      control = h("input", {
        class: "input",
        id: inputId,
        type: "number",
        value: String(value),
        min: field.minimum,
        max: field.maximum,
        step: field.step,
        required: true,
        inputmode: "decimal",
        dataset: { settingKey: field.key }
      });
    } else {
      control = h("input", {
        class: "input",
        id: inputId,
        type: "text",
        value,
        maxlength: field.maxLength,
        dataset: { settingKey: field.key }
      });
    }
    return h(
      "div",
      { class: "plugin-setting" },
      h("label", { class: "field__label", attrs: { for: inputId }, text: field.title }),
      control
    );
  }

  async #saveSettings() {
    const id = this.#settingsId;
    const record = this.#plugins.find(id);
    if (!record) {
      this.#setSettingsError("插件已卸载，无法保存设置");
      return;
    }
    const refs = this.#settingsDialog.refs;
    if (refs.settingsSave.disabled) return;
    const values = {};
    for (const control of refs.settingsFields.querySelectorAll("[data-setting-key]")) {
      const field = record.manifest.settings.find((entry) => entry.key === control.dataset.settingKey);
      if (!field) continue;
      if (field.type === "boolean") values[field.key] = control.checked;
      else if (field.type === "number") {
        values[field.key] = control.valueAsNumber;
        if (!control.validity.valid || !Number.isFinite(values[field.key])) {
          this.#setSettingsError(`请为“${field.title}”填写符合范围和步进要求的数字`);
          control.focus();
          return;
        }
      } else values[field.key] = control.value;
    }

    const session = this.#settingsSession;
    refs.settingsSave.disabled = true;
    this.#setSettingsError("");
    let result;
    try {
      result = await this.#plugins.updateSettings(id, values);
    } catch (error) {
      result = { ok: false, error: toUserMessage(error, { fallback: "插件设置保存失败" }) };
    }
    if (!result.ok) {
      if (session === this.#settingsSession) {
        refs.settingsSave.disabled = false;
        this.#setSettingsError(result.error);
      } else this.#toast.show(result.error);
      return;
    }
    if (session === this.#settingsSession) this.#settingsDialog.close();
    this.#toast.show(`已保存「${record.manifest.name}」的设置`);
  }

  #setError(message) {
    const { error } = this.#dialog.refs;
    error.textContent = message;
    error.hidden = !message;
  }

  #setSettingsError(message) {
    if (!this.#settingsDialog) return;
    const { settingsError } = this.#settingsDialog.refs;
    settingsError.textContent = message;
    settingsError.hidden = !message;
  }
}
