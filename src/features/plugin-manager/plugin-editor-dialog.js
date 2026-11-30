import { h } from "../../lib/dom.js";
import { toUserMessage } from "../../lib/errors.js";
import { confirmDialog } from "../../ui/confirm.js";
import { Dialog } from "../../ui/dialog.js";
import {
  DEFAULT_PLUGIN_SOURCE,
  DEFAULT_PLUGIN_STYLE,
  defaultPluginManifest,
  normalizePluginPackage,
  permissionDiff
} from "./plugin-model.js";

const TEMPLATE = `
  <form class="plugin-editor" data-ref="form" autocomplete="off" novalidate>
    <section class="plugin-review" data-ref="review" hidden>
      <h3 class="section__title" data-ref="reviewTitle">安装前复核</h3>
      <p class="plugin-review__meta" data-ref="reviewMeta"></p>
      <p class="hint">作者与权限均为包内声明，不代表已经过身份验证或安全审核。请检查权限、网络来源和下方完整源码后再保存。</p>
      <p class="plugin-review__permissions" data-ref="reviewPermissions"></p>
      <ul class="plugin-review__hosts" data-ref="reviewHosts"></ul>
      <p class="plugin-review__diff" data-ref="reviewDiff" hidden></p>
    </section>

    <section class="section">
      <h3 class="section__title">基本信息</h3>
      <div class="plugin-editor__grid">
        <div class="field">
          <label class="field__label" for="plugin-editor-id">插件 ID</label>
          <input class="input" id="plugin-editor-id" data-ref="idInput" type="text"
                 maxlength="128" spellcheck="false" placeholder="local.example.name">
        </div>
        <div class="field">
          <label class="field__label" for="plugin-editor-name">名称</label>
          <input class="input" id="plugin-editor-name" data-ref="nameInput" type="text"
                 maxlength="40" placeholder="我的插件">
        </div>
        <div class="field">
          <label class="field__label" for="plugin-editor-version">版本</label>
          <input class="input" id="plugin-editor-version" data-ref="versionInput" type="text"
                 maxlength="30" spellcheck="false" placeholder="1.0.0">
        </div>
        <div class="field">
          <label class="field__label" for="plugin-editor-author">作者</label>
          <input class="input" id="plugin-editor-author" data-ref="authorInput" type="text"
                 maxlength="80" placeholder="可留空">
        </div>
      </div>
      <div class="field">
        <label class="field__label" for="plugin-editor-description">说明</label>
        <textarea class="input plugin-editor__textarea" id="plugin-editor-description"
                  data-ref="descriptionInput" rows="3" maxlength="200"></textarea>
      </div>
    </section>

    <section class="section">
      <h3 class="section__title">权限与小组件</h3>
      <div class="plugin-editor__permissions">
        <label class="plugin-check">
          <input type="checkbox" data-ref="storagePermission">
          <span>私有存储（storage）</span>
        </label>
        <label class="plugin-check">
          <input type="checkbox" data-ref="navigationPermission">
          <span>打开网址（navigation）</span>
        </label>
      </div>
      <div class="field">
        <label class="field__label" for="plugin-editor-hosts">网络来源（每行一个）</label>
        <textarea class="input plugin-editor__textarea plugin-editor__code" id="plugin-editor-hosts"
                  data-ref="hostsInput" rows="4" spellcheck="false"
                  placeholder="https://example.com/*"></textarea>
        <p class="hint">留空表示默认无网络。仅允许 HTTPS 来源，HTTP 只用于本机开发地址。</p>
      </div>
      <div class="field plugin-editor__size">
        <label class="field__label" for="plugin-editor-size">小组件尺寸</label>
        <select class="select" id="plugin-editor-size" data-ref="sizeSelect">
          <option value="half">半宽</option>
          <option value="full">整宽</option>
        </select>
      </div>
    </section>

    <section class="section">
      <h3 class="section__title">设置字段</h3>
      <div class="field">
        <label class="field__label" for="plugin-editor-settings">settings JSON</label>
        <textarea class="input plugin-editor__textarea plugin-editor__code plugin-editor__settings"
                  id="plugin-editor-settings" data-ref="settingsInput" rows="6" spellcheck="false"></textarea>
        <p class="hint">支持 boolean、string、number、select；字段规则由保存时的清单校验统一检查。</p>
      </div>
    </section>

    <section class="section">
      <h3 class="section__title">JavaScript</h3>
      <textarea class="input plugin-editor__textarea plugin-editor__code plugin-editor__source"
                data-ref="sourceInput" aria-label="plugin.js 源码" rows="16" spellcheck="false"></textarea>
    </section>

    <section class="section">
      <h3 class="section__title">CSS</h3>
      <textarea class="input plugin-editor__textarea plugin-editor__code plugin-editor__style"
                data-ref="styleInput" aria-label="style.css 源码" rows="10" spellcheck="false"></textarea>
    </section>

    <section class="plugin-preview" data-ref="previewSection" hidden>
      <div class="plugin-preview__header">
        <h3 class="section__title">手动预览</h3>
        <span class="hint" data-ref="previewStatus" role="status"></span>
      </div>
      <div class="plugin-preview__mount" data-ref="previewMount"></div>
      <p class="hint">预览使用临时沙箱与草稿数据命名空间；修改内容后需重新点击预览，不会随按键自动运行。</p>
    </section>

    <p class="form-error" data-ref="error" role="alert" hidden></p>
    <div class="dialog__actions plugin-editor__actions">
      <button type="button" class="btn btn--ghost" data-ref="previewBtn">预览</button>
      <button type="submit" class="btn btn--outline" data-ref="saveBtn">保存</button>
      <button type="button" class="btn btn--primary" data-ref="saveEnableBtn">保存并启用</button>
    </div>
  </form>`;

function permissionLabel(permission) {
  if (permission === "storage") return "私有存储（storage）";
  if (permission === "navigation") return "打开网址（navigation）";
  return permission;
}

/**
 * 插件源码编辑器。新建、编辑和导入共用草稿表单；只有点击预览才运行草稿。
 */
export class PluginEditorDialog {
  #plugins;
  #pluginHost;
  #toast;
  #onSaved;
  #dialog;
  #mode = "new";
  #editingId = null;
  #session = 0;
  #editSequence = 0;
  #saving = false;
  #previewing = false;
  #previewSequence = 0;
  #previewInstance = null;
  #previewQueue = Promise.resolve();

  /**
   * @param {{
   *   plugins: import("./plugin-service.js").PluginService,
   *   pluginHost: import("./runtime/plugin-host.js").PluginHost,
   *   toast: import("../../ui/toast.js").Toast,
   *   onSaved?: (detail: { id: string, result: object }) => void
   * }} deps
   */
  constructor({ plugins, pluginHost, toast, onSaved = null }) {
    this.#plugins = plugins;
    this.#pluginHost = pluginHost;
    this.#toast = toast;
    this.#onSaved = onSaved;
    this.#dialog = new Dialog({
      title: "插件编辑器",
      className: "dialog--plugin-editor",
      content: TEMPLATE
    });
    this.#bind();
  }

  /** 打开一份带默认源码的新草稿。 */
  openForNew() {
    this.#open({
      format: "clean-newtab-plugin",
      formatVersion: 1,
      manifest: defaultPluginManifest(),
      files: { "plugin.js": DEFAULT_PLUGIN_SOURCE, "style.css": DEFAULT_PLUGIN_STYLE }
    }, "new");
  }

  /** 读取已安装版本并编辑；读取失败不会覆盖当前草稿。 */
  async openForEdit(id) {
    const request = ++this.#editSequence;
    const record = this.#plugins.find(id);
    if (!record) {
      this.#toast.show("插件已卸载，无法编辑");
      return;
    }
    try {
      const pkg = await this.#plugins.packageFor(id);
      if (request !== this.#editSequence) return;
      this.#open(pkg, "edit", id);
    } catch (error) {
      if (request === this.#editSequence) {
        this.#toast.show(toUserMessage(error, { fallback: "插件源码读取失败" }));
      }
    }
  }

  /** 打开已解析的导入包，供用户复核并继续编辑源码和权限。 */
  openForImport(input) {
    const result = normalizePluginPackage(input);
    if (!result.ok) {
      this.#toast.show(`导入失败：${result.error}`);
      return;
    }
    this.#open(result.value, "import");
  }

  #bind() {
    const refs = this.#dialog.refs;
    refs.form.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.#save(false);
    });
    refs.saveEnableBtn.addEventListener("click", () => void this.#save(true));
    refs.previewBtn.addEventListener("click", () => this.#preview());
    refs.form.addEventListener("input", () => {
      this.#setError("");
      if (this.#previewInstance && this.#dialog.isOpen) {
        refs.previewStatus.textContent = "草稿已修改；点击“预览”重新运行最新内容";
      }
    });
    this.#dialog.onClose(() => {
      this.#session += 1;
      this.#saving = false;
      this.#invalidatePreview();
      this.#syncBusy();
      refs.reviewHosts.replaceChildren();
      refs.sourceInput.value = "";
      refs.styleInput.value = "";
      refs.settingsInput.value = "";
      refs.hostsInput.value = "";
    });
  }

  #open(pkg, mode, editingId = null) {
    this.#session += 1;
    this.#editSequence += 1;
    this.#invalidatePreview();
    this.#mode = mode;
    this.#editingId = editingId;
    this.#saving = false;
    this.#setError("");

    const { manifest } = pkg;
    const refs = this.#dialog.refs;
    refs.idInput.value = manifest.id;
    refs.idInput.readOnly = mode === "edit";
    refs.nameInput.value = manifest.name;
    refs.versionInput.value = manifest.version;
    refs.descriptionInput.value = manifest.description;
    refs.authorInput.value = manifest.author;
    refs.storagePermission.checked = manifest.permissions.includes("storage");
    refs.navigationPermission.checked = manifest.permissions.includes("navigation");
    refs.hostsInput.value = manifest.hosts.join("\n");
    refs.sizeSelect.value = manifest.contributes.widget.size;
    refs.settingsInput.value = JSON.stringify(manifest.settings, null, 2);
    refs.sourceInput.value = pkg.files["plugin.js"];
    refs.styleInput.value = pkg.files["style.css"];

    if (mode === "new") this.#dialog.setTitle("新建插件");
    else if (mode === "edit") this.#dialog.setTitle(`编辑「${manifest.name}」`);
    else this.#dialog.setTitle(this.#plugins.find(manifest.id) ? "复核并更新插件" : "复核并导入插件");
    this.#renderReview(pkg, mode === "import");
    this.#syncBusy();
    this.#dialog.open();
    refs.nameInput.focus();
  }

  #renderReview(pkg, visible) {
    const refs = this.#dialog.refs;
    refs.review.hidden = !visible;
    if (!visible) return;
    const { manifest } = pkg;
    const existing = this.#plugins.find(manifest.id);
    refs.reviewTitle.textContent = existing ? "更新前复核" : "安装前复核";
    refs.reviewMeta.textContent = `${manifest.name} · ${manifest.id} · v${manifest.version}`
      + (manifest.author ? ` · 作者声明：${manifest.author}` : " · 未声明作者");
    refs.reviewPermissions.textContent = manifest.permissions.length
      ? `额外权限：${manifest.permissions.map(permissionLabel).join("、")}`
      : "额外权限：无";
    refs.reviewHosts.replaceChildren(...(manifest.hosts.length
      ? manifest.hosts.map((host) => h("li", { text: `网络来源：${host}` }))
      : [h("li", { text: "网络来源：无（默认无网络）" })]));
    if (existing) {
      const diff = permissionDiff(existing.manifest, manifest);
      const additions = [
        ...diff.permissions.map(permissionLabel),
        ...diff.hosts.map((host) => `网络来源 ${host}`)
      ];
      refs.reviewDiff.textContent = additions.length
        ? `本次新增授权：${additions.join("、")}。保存后将停用插件，需要重新启用。`
        : "相同 ID 表示更新现有插件；保存会替换当前版本，旧版本可回滚。";
      refs.reviewDiff.hidden = false;
    } else {
      refs.reviewDiff.textContent = "";
      refs.reviewDiff.hidden = true;
    }
  }

  #readPackage() {
    const refs = this.#dialog.refs;
    let settings;
    try {
      const text = refs.settingsInput.value.trim();
      settings = text ? JSON.parse(text) : [];
    } catch {
      return { ok: false, error: "settings JSON 不是有效的 JSON" };
    }
    const permissions = [];
    if (refs.storagePermission.checked) permissions.push("storage");
    if (refs.navigationPermission.checked) permissions.push("navigation");
    return normalizePluginPackage({
      format: "clean-newtab-plugin",
      formatVersion: 1,
      manifest: {
        id: refs.idInput.value,
        name: refs.nameInput.value,
        version: refs.versionInput.value,
        description: refs.descriptionInput.value,
        author: refs.authorInput.value,
        apiVersion: 1,
        permissions,
        hosts: refs.hostsInput.value.split(/\r?\n/).map((host) => host.trim()).filter(Boolean),
        contributes: {
          widget: { slot: "main.afterShortcuts", size: refs.sizeSelect.value }
        },
        settings
      },
      files: {
        "plugin.js": refs.sourceInput.value,
        "style.css": refs.styleInput.value
      }
    });
  }

  async #save(enable) {
    if (this.#saving) return;
    const draft = this.#readPackage();
    if (!draft.ok) {
      this.#setError(draft.error);
      return;
    }
    this.#setError("");
    const pkg = draft.value;
    const id = pkg.manifest.id;
    const mode = this.#mode;
    const editingId = this.#editingId;
    const session = this.#session;
    const existing = mode === "edit"
      ? this.#plugins.find(editingId)
      : mode === "import" ? this.#plugins.find(id) : null;
    if (mode === "edit" && !existing) {
      this.#setError("插件已卸载，草稿仍保留在编辑器中");
      return;
    }
    const updating = mode === "edit" || (mode === "import" && Boolean(existing));
    const diff = existing ? permissionDiff(existing.manifest, pkg.manifest) : { permissions: [], hosts: [] };
    const additions = [
      ...diff.permissions.map(permissionLabel),
      ...diff.hosts.map((host) => `网络来源 ${host}`)
    ];

    // 同 ID 导入必须明确选择更新；任何更新增加授权时都要再次确认。
    if ((mode === "import" && updating) || additions.length) {
      let message = mode === "import" && updating
        ? `将用导入的包更新「${existing.manifest.name}」（${id}），旧版本会保留用于回滚。`
        : `此次更新会为「${existing.manifest.name}」增加权限或网络来源。`;
      if (additions.length) {
        message += ` 新增授权：${additions.join("、")}。更新后插件会保持停用，需要重新启用。`;
      }
      message += " 请确认已复核完整源码和权限声明。";
      const confirmed = await confirmDialog({
        title: updating ? "确认更新插件" : "确认插件权限",
        message,
        confirmLabel: "确认更新"
      });
      if (!confirmed || session !== this.#session) return;
    }

    this.#saving = true;
    this.#syncBusy();
    let result;
    try {
      result = updating
        ? await this.#plugins.update(updating && mode === "edit" ? editingId : id, pkg)
        : await this.#plugins.install(pkg);
    } catch (error) {
      result = { ok: false, error: toUserMessage(error, { fallback: "插件保存失败" }) };
    }

    if (!result.ok) {
      if (session === this.#session) {
        this.#saving = false;
        this.#syncBusy();
        this.#setError(`保存失败：${result.error}。草稿已保留。`);
      } else this.#toast.show(`保存失败：${result.error}`);
      return;
    }

    const needsReview = Boolean(result.needsReview || additions.length);
    let enableError = "";
    if (enable && !needsReview) {
      try {
        const enabled = await this.#plugins.setEnabled(id, true);
        if (!enabled.ok) enableError = enabled.error;
      } catch (error) {
        enableError = toUserMessage(error, { fallback: "插件启用失败" });
      }
    }

    if (session === this.#session) {
      // 已落盘后切换为编辑模式，即使启用失败，再次保存也不会重复安装。
      this.#mode = "edit";
      this.#editingId = id;
      this.#dialog.refs.idInput.readOnly = true;
      this.#saving = false;
      this.#syncBusy();
    }
    this.#onSaved?.({ id, result });

    if (enableError) {
      if (session === this.#session) this.#setError(`插件已保存，但启用失败：${enableError}`);
      else this.#toast.show(`插件已保存，但启用失败：${enableError}`);
      return;
    }

    if (session === this.#session) this.#dialog.close();
    if (needsReview) {
      this.#toast.show(`已更新「${pkg.manifest.name}」。因新增权限或网络来源，请手动重新启用。`, { duration: 4500 });
    } else if (enable) this.#toast.show(`已保存并启用「${pkg.manifest.name}」`);
    else if (updating) this.#toast.show(`已更新「${pkg.manifest.name}」`);
    else this.#toast.show(`已安装「${pkg.manifest.name}」，尚未启用`);
  }

  #preview() {
    if (this.#saving || this.#previewing) return;
    const draft = this.#readPackage();
    if (!draft.ok) {
      this.#setError(draft.error);
      return;
    }
    this.#setError("");
    const sequence = ++this.#previewSequence;
    const session = this.#session;
    const refs = this.#dialog.refs;
    this.#previewing = true;
    refs.previewSection.hidden = false;
    refs.previewStatus.textContent = "正在准备预览…";
    refs.previewStatus.classList.remove("is-error");
    this.#syncBusy();

    const run = async () => {
      const previous = this.#previewInstance;
      this.#previewInstance = null;
      if (previous) await this.#pluginHost.stopPreview(previous);
      if (sequence !== this.#previewSequence || session !== this.#session || !this.#dialog.isOpen) return;

      refs.previewMount.replaceChildren();
      refs.previewStatus.textContent = "正在启动独立沙箱…";
      let result;
      try {
        result = await this.#pluginHost.preview(draft.value, refs.previewMount);
      } catch (error) {
        result = { ok: false, error: toUserMessage(error, { fallback: "插件预览失败" }) };
      }
      if (sequence !== this.#previewSequence || session !== this.#session || !this.#dialog.isOpen) {
        if (result.ok) await this.#pluginHost.stopPreview(result.instance);
        return;
      }
      if (!result.ok) {
        refs.previewMount.replaceChildren();
        refs.previewStatus.textContent = `预览失败：${result.error}`;
        refs.previewStatus.classList.add("is-error");
        this.#setError(`预览失败：${result.error}。草稿已保留。`);
        return;
      }
      this.#previewInstance = result.instance;
      refs.previewStatus.textContent = "预览运行中；修改草稿不会自动重载";
      refs.previewStatus.classList.remove("is-error");
    };

    const task = this.#previewQueue.catch(() => {}).then(run);
    this.#previewQueue = task.catch((error) => {
      if (sequence === this.#previewSequence && session === this.#session) {
        const message = toUserMessage(error, { fallback: "插件预览失败" });
        refs.previewStatus.textContent = `预览失败：${message}`;
        refs.previewStatus.classList.add("is-error");
        this.#setError(`预览失败：${message}。草稿已保留。`);
      }
    }).finally(() => {
      if (sequence === this.#previewSequence) {
        this.#previewing = false;
        this.#syncBusy();
      }
    });
  }

  /** 关闭或重开时使在途预览失效，并按顺序销毁活跃实例。 */
  #invalidatePreview() {
    this.#previewSequence += 1;
    this.#previewing = false;
    const instance = this.#previewInstance;
    this.#previewInstance = null;
    const refs = this.#dialog.refs;
    refs.previewSection.hidden = true;
    refs.previewStatus.textContent = "";
    refs.previewStatus.classList.remove("is-error");
    const cleanup = async () => {
      if (instance) await this.#pluginHost.stopPreview(instance);
      refs.previewMount.replaceChildren();
    };
    this.#previewQueue = this.#previewQueue.catch(() => {}).then(cleanup).catch((error) => {
      console.warn("[plugins] 停止预览失败:", error);
    });
  }

  #syncBusy() {
    const refs = this.#dialog.refs;
    refs.saveBtn.disabled = this.#saving;
    refs.saveEnableBtn.disabled = this.#saving;
    refs.previewBtn.disabled = this.#saving || this.#previewing;
    refs.previewBtn.textContent = this.#previewInstance ? "重新预览" : "预览";
    refs.previewBtn.setAttribute("aria-busy", String(this.#previewing));
  }

  #setError(message) {
    const { error } = this.#dialog.refs;
    error.textContent = message;
    error.hidden = !message;
  }
}
