import { toHttpUrl } from "../../lib/url.js";
import { Dialog } from "../../ui/dialog.js";
import { icon } from "../../ui/icons.js";
import { createSiteIcon } from "../site-icons/site-icon.js";
import { NAME_MAX, validateShortcutInput } from "./shortcut-model.js";
import { TitleAutofill } from "./title-autofill.js";

const UNDO_WINDOW_MS = 10000;

const TEMPLATE = `
  <form data-ref="form" autocomplete="off" novalidate>
    <div class="field">
      <label class="field__label" for="shortcut-url">网址</label>
      <input class="input" id="shortcut-url" data-ref="urlInput" type="text" inputmode="url"
             spellcheck="false" placeholder="例如：github.com">
    </div>
    <div class="field">
      <label class="field__label" for="shortcut-name">名称</label>
      <input class="input" id="shortcut-name" data-ref="nameInput" type="text"
             maxlength="${NAME_MAX}" placeholder="留空则使用网页标题">
      <p class="hint" data-ref="titleHint" hidden></p>
    </div>
    <div class="field">
      <span class="field__label">图标</span>
      <div class="icon-editor">
        <span class="icon-editor__preview" data-ref="iconPreview" aria-hidden="true"></span>
        <div class="icon-editor__side">
          <button type="button" class="btn btn--outline btn--sm" data-ref="refreshBtn">
            <i data-icon="refresh" data-size="14"></i><span>刷新图标</span>
          </button>
          <p class="hint" data-ref="iconHint"></p>
        </div>
      </div>
    </div>
    <p class="form-error" data-ref="error" role="alert" hidden></p>
    <div class="dialog__actions">
      <button type="button" class="btn btn--danger-ghost dialog__actions-start" data-ref="deleteBtn" hidden>删除</button>
      <button type="button" class="btn btn--ghost" data-ref="cancelBtn">取消</button>
      <button type="submit" class="btn btn--primary">保存</button>
    </div>
  </form>`;

/** 添加 / 编辑快捷方式的弹窗。 */
export class ShortcutDialog {
  #shortcuts;
  #icons;
  #toast;
  #onRemove;
  #dialog;
  #autofill;
  /** 正在编辑的快捷方式 id；添加模式下为 null */
  #editingId = null;
  #refreshing = false;
  /** 「刷新图标」的请求序号：网址改了或弹窗关了，在途的结果就作废 */
  #refreshSeq = 0;

  /**
   * @param {{
   *   shortcuts: import("./shortcut-service.js").ShortcutService,
   *   icons: import("../site-icons/icon-service.js").IconService,
   *   toast: import("../../ui/toast.js").Toast,
   *   onRemove: (id: string) => void
   * }} deps
   */
  constructor({ shortcuts, icons, toast, onRemove }) {
    this.#shortcuts = shortcuts;
    this.#icons = icons;
    this.#toast = toast;
    this.#onRemove = onRemove;
    this.#dialog = new Dialog({ content: TEMPLATE });

    const { nameInput, urlInput, titleHint } = this.#dialog.refs;
    this.#autofill = new TitleAutofill({
      nameInput,
      urlInput,
      hint: titleHint,
      isActive: () => this.#dialog.isOpen,
      // 名称变了，首字徽章也要跟着变
      onFilled: () => this.#renderIcon()
    });
    this.#bind();
  }

  openForAdd() {
    this.#open({ id: null, name: "", url: "" });
    this.#dialog.refs.urlInput.focus();
  }

  openForEdit(id) {
    const item = this.#shortcuts.find(id);
    if (!item) return;
    this.#open(item);
    this.#dialog.refs.nameInput.focus();
  }

  #open({ id, name, url }) {
    const { nameInput, urlInput, deleteBtn } = this.#dialog.refs;
    this.#editingId = id;
    this.#dialog.setTitle(id ? "编辑快捷方式" : "添加快捷方式");
    nameInput.value = name;
    urlInput.value = url;
    deleteBtn.hidden = !id;
    this.#setError("");
    this.#autofill.reset();
    this.#stopRefreshing();
    this.#renderIcon();
    this.#dialog.open();
  }

  #bind() {
    const { form, nameInput, urlInput, refreshBtn, deleteBtn, cancelBtn } = this.#dialog.refs;

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.#save();
    });
    cancelBtn.addEventListener("click", () => this.#dialog.close());
    deleteBtn.addEventListener("click", () => {
      const id = this.#editingId;
      this.#dialog.close();
      this.#onRemove(id);
    });
    refreshBtn.addEventListener("click", () => this.#refreshIcon());

    urlInput.addEventListener("input", () => {
      this.#setError("");
      // 网址变了，在途的刷新结果不再对应当前输入
      this.#stopRefreshing();
      this.#renderIcon();
    });
    nameInput.addEventListener("input", () => this.#renderIcon());

    this.#dialog.onClose(() => {
      this.#autofill.reset();
      this.#stopRefreshing();
    });
    // 后台取到图标（或其它标签页同步过来）时更新预览
    this.#icons.on("change", () => {
      if (this.#dialog.isOpen && !this.#refreshing) this.#renderIcon();
    });
  }

  #save() {
    const { nameInput, urlInput } = this.#dialog.refs;
    const result = validateShortcutInput({ name: nameInput.value, url: urlInput.value });
    if (!result.ok) {
      this.#setError(result.error);
      urlInput.focus();
      return;
    }
    const { name, url } = result.value;
    const id = this.#editingId;
    // 先关弹窗再弹提示：提示条才会出现在页面上而不是即将消失的弹窗里
    this.#dialog.close();

    if (!id) {
      this.#shortcuts.add({ name, url });
      this.#toast.show(`已添加「${name}」`);
      return;
    }

    const previous = this.#shortcuts.update(id, { name, url });
    if (!previous) {
      this.#toast.show("该快捷方式已不存在，可能已在其它标签页中删除", { duration: 4000 });
      return;
    }
    if (previous.name === name && previous.url === url) return;
    this.#toast.show(`已修改「${name}」`, {
      duration: UNDO_WINDOW_MS,
      action: {
        label: "撤销",
        run: () => {
          if (this.#shortcuts.update(id, previous)) this.#toast.show(`已撤销对「${previous.name}」的修改`);
        }
      }
    });
  }

  /** 「刷新图标」：忽略缓存，向站点重新请求一次 */
  async #refreshIcon() {
    const { urlInput } = this.#dialog.refs;
    const url = toHttpUrl(urlInput.value);
    if (!url) {
      this.#setIconHint("请先填写有效的网址", "error");
      urlInput.focus();
      return;
    }

    const seq = ++this.#refreshSeq;
    this.#setRefreshing(true);
    this.#setIconHint("正在获取网站图标…", "pending");
    const entry = await this.#icons.refresh(url);

    if (seq !== this.#refreshSeq) return;
    this.#setRefreshing(false);
    this.#renderIcon();
    if (entry?.status === "ok") this.#setIconHint("图标已更新", "success");
    else this.#setIconHint("未能获取网站图标，将显示名称首字", "error");
  }

  #stopRefreshing() {
    this.#refreshSeq += 1;
    this.#setRefreshing(false);
  }

  #setRefreshing(refreshing) {
    const { refreshBtn } = this.#dialog.refs;
    this.#refreshing = refreshing;
    refreshBtn.disabled = refreshing;
    refreshBtn.setAttribute("aria-busy", String(refreshing));
  }

  /** 按当前输入与本地缓存更新图标预览。只读缓存，不发任何网络请求 */
  #renderIcon() {
    const { nameInput, urlInput, iconPreview } = this.#dialog.refs;
    const url = toHttpUrl(urlInput.value);
    const entry = url ? this.#icons.get(url) : null;
    iconPreview.replaceChildren(
      url ? createSiteIcon({ name: nameInput.value, url }, entry) : icon("globe", 22)
    );
    // 刷新进行中时保留「正在获取…」的提示
    if (this.#refreshing) return;
    if (entry?.status === "ok") this.#setIconHint("已使用本地缓存的图标");
    else if (entry?.status === "failed") this.#setIconHint("这个网站没有取到图标，将显示名称首字");
    else this.#setIconHint("保存时会从该网站获取一次图标，并缓存在本地");
  }

  #setIconHint(text, tone = "") {
    const { iconHint } = this.#dialog.refs;
    iconHint.textContent = text;
    iconHint.className = `hint${tone ? ` is-${tone}` : ""}`;
  }

  #setError(message) {
    const { error } = this.#dialog.refs;
    error.textContent = message;
    error.hidden = !message;
  }
}
