import { fillSelect, h } from "../../lib/dom.js";
import { Dialog } from "../../ui/dialog.js";
import { icon } from "../../ui/icons.js";
import { createEngineIcon } from "./engine-icon.js";
import { ENGINE_NAME_MAX } from "./engine-model.js";

const TEMPLATE = `
  <section class="section">
    <h3 class="section__title">默认搜索引擎</h3>
    <p class="hint">浏览器启动时自动选中；不指定则沿用最后一次使用的引擎。</p>
    <select class="select" data-ref="defaultSelect" aria-label="默认搜索引擎"></select>
  </section>

  <section class="section">
    <h3 class="section__title">引擎列表</h3>
    <p class="hint">顺序即下拉菜单里的顺序。内置引擎删除后可以随时恢复。</p>
    <ul class="engine-rows" data-ref="rows"></ul>
    <button type="button" class="btn btn--ghost btn--sm" data-ref="restoreBtn" hidden>
      <i data-icon="undo" data-size="14"></i><span>恢复已删除的内置引擎</span>
    </button>
  </section>

  <form class="section" data-ref="form" autocomplete="off" novalidate>
    <h3 class="section__title">添加搜索引擎</h3>
    <div class="field">
      <label class="field__label" for="engine-name">名称</label>
      <input class="input" id="engine-name" data-ref="nameInput" type="text"
             maxlength="${ENGINE_NAME_MAX}" placeholder="例如：知乎">
    </div>
    <div class="field">
      <label class="field__label" for="engine-url">搜索地址</label>
      <input class="input" id="engine-url" data-ref="urlInput" type="text"
             placeholder="例如：https://www.zhihu.com/search?q=">
      <p class="hint">关键词默认拼在地址末尾，也可以用 %s 指定位置。</p>
    </div>
    <p class="form-error" data-ref="error" role="alert" hidden></p>
    <div class="dialog__actions">
      <button type="submit" class="btn btn--primary">添加</button>
    </div>
  </form>`;

/** 搜索引擎管理弹窗：指定默认引擎、排序、删除 / 恢复、添加自定义引擎。 */
export class EngineManagerDialog {
  #engines;
  #toast;
  #dialog;

  /** @param {{ engines: import("./engine-service.js").EngineService, toast: import("../../ui/toast.js").Toast }} deps */
  constructor({ engines, toast }) {
    this.#engines = engines;
    this.#toast = toast;
    this.#dialog = new Dialog({ title: "搜索引擎", className: "dialog--engines", content: TEMPLATE });
    this.#bind();
    engines.on("change", () => {
      if (this.#dialog.isOpen) this.#render();
    });
  }

  open() {
    this.#setError("");
    this.#render();
    this.#dialog.open();
  }

  #bind() {
    const { defaultSelect, rows, restoreBtn, form, nameInput, urlInput } = this.#dialog.refs;

    defaultSelect.addEventListener("change", () => this.#changeDefault(defaultSelect.value));

    rows.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;
      const { action, id } = button.dataset;
      if (action === "remove") this.#remove(id);
      else this.#engines.move(id, action);
    });

    restoreBtn.addEventListener("click", async () => {
      const count = await this.#engines.restoreBuiltins();
      if (count) this.#toast.show(`已恢复 ${count} 个内置搜索引擎`);
    });

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.#add();
    });
    nameInput.addEventListener("input", () => this.#setError(""));
    urlInput.addEventListener("input", () => this.#setError(""));
    this.#dialog.onClose(() => {
      rows.replaceChildren();
      defaultSelect.replaceChildren();
    });
  }

  async #changeDefault(id) {
    await this.#engines.setDefault(id);
    const engine = this.#engines.find(id);
    this.#toast.show(
      engine ? `已将「${engine.name}」设为默认搜索引擎` : "已取消默认引擎，将沿用最后一次使用的引擎",
      { duration: 3600 }
    );
  }

  async #add() {
    const { nameInput, urlInput } = this.#dialog.refs;
    const result = await this.#engines.addCustom({ name: nameInput.value, url: urlInput.value });
    if (!result.ok) {
      this.#setError(result.error);
      return;
    }
    nameInput.value = "";
    urlInput.value = "";
    this.#setError("");
    this.#toast.show(`已添加搜索引擎「${result.engine.name}」`);
  }

  async #remove(id) {
    const result = await this.#engines.remove(id);
    this.#toast.show(result.ok ? `已删除搜索引擎「${result.name}」` : result.error);
  }

  #setError(message) {
    const { error } = this.#dialog.refs;
    error.textContent = message;
    error.hidden = !message;
  }

  #render() {
    const { defaultSelect, rows, restoreBtn } = this.#dialog.refs;
    const list = this.#engines.engines;

    fillSelect(
      defaultSelect,
      [
        { value: "", label: "不指定（沿用最后一次使用）" },
        ...list.map((engine) => ({
          value: engine.id,
          label: engine.custom ? `${engine.name}（自定义）` : engine.name
        }))
      ],
      this.#engines.defaultId
    );

    restoreBtn.hidden = this.#engines.removedBuiltinCount === 0;
    rows.replaceChildren(...list.map((engine, index) => this.#createRow(engine, index, list.length)));
  }

  #createRow(engine, index, total) {
    const actionButton = (action, iconName, label, disabled = false) => h(
      "button",
      {
        type: "button",
        class: `icon-btn icon-btn--plain icon-btn--sm${action === "remove" ? " icon-btn--danger" : ""}`,
        dataset: { action, id: engine.id },
        title: label,
        "aria-label": `${label}「${engine.name}」`,
        disabled
      },
      icon(iconName, 16)
    );

    return h(
      "li",
      { class: "engine-row", dataset: { engineId: engine.id } },
      createEngineIcon(engine),
      h(
        "div",
        { class: "engine-row__info" },
        h(
          "div",
          { class: "engine-row__title" },
          h("span", { class: "engine-row__name", text: engine.name }),
          engine.custom ? null : h("span", { class: "tag", text: "内置" })
        ),
        h("span", { class: "engine-row__url", text: engine.searchUrl })
      ),
      h(
        "div",
        { class: "engine-row__actions" },
        actionButton("up", "arrow-up", "上移", index === 0),
        actionButton("down", "arrow-down", "下移", index === total - 1),
        actionButton("remove", "trash", total > 1 ? "删除" : "至少需要保留一个搜索引擎", total <= 1)
      )
    );
  }
}
