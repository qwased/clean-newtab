import { collectRefs, h } from "../../lib/dom.js";
import { navigateTo } from "../../lib/net.js";
import { looksLikeUrl, normalizeUrl } from "../../lib/url.js";
import { registerDismissable } from "../../ui/dismiss.js";
import { icon } from "../../ui/icons.js";
import { createEngineIcon } from "./engine-icon.js";

/**
 * 搜索栏：输入框 + 引擎切换下拉。
 * 输入看起来像网址时直达，否则交给当前搜索引擎。
 */
export class SearchBar {
  #engines;
  #onManage;
  #refs;

  /**
   * @param {HTMLFormElement} root newtab.html 里的 #search
   * @param {{ engines: import("./engine-service.js").EngineService, onManageEngines: () => void }} deps
   */
  constructor(root, { engines, onManageEngines }) {
    this.#engines = engines;
    this.#onManage = onManageEngines;
    this.#refs = { root, ...collectRefs(root) };
    this.#bind();
    this.#render();
    engines.on("change", () => this.#render());
  }

  #bind() {
    const { root, input, clearBtn, engineBtn, menu, manageBtn } = this.#refs;

    root.addEventListener("submit", (event) => {
      event.preventDefault();
      this.#submit();
    });

    input.addEventListener("input", () => this.#syncClearButton());
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && input.value) {
        input.value = "";
        this.#syncClearButton();
      }
    });
    clearBtn.addEventListener("click", () => {
      input.value = "";
      this.#syncClearButton();
      input.focus();
    });

    engineBtn.addEventListener("click", () => this.#setMenuOpen(menu.hidden));
    manageBtn.addEventListener("click", () => {
      this.#setMenuOpen(false);
      this.#onManage();
    });
    registerDismissable({
      isOpen: () => !menu.hidden,
      contains: (target) => menu.contains(target) || engineBtn.contains(target),
      close: () => this.#setMenuOpen(false)
    });
  }

  #submit() {
    const query = this.#refs.input.value.trim();
    if (!query) return;
    // 网址统一走规范化（localhost / 内网 IP 会自动补 http）
    const target = looksLikeUrl(query) ? normalizeUrl(query) : this.#engines.searchUrlFor(query);
    if (target) navigateTo(target);
  }

  #syncClearButton() {
    this.#refs.clearBtn.hidden = !this.#refs.input.value.trim();
  }

  #setMenuOpen(open) {
    this.#refs.menu.hidden = !open;
    this.#refs.engineBtn.setAttribute("aria-expanded", String(open));
  }

  #render() {
    const current = this.#engines.current;
    if (!current) return;
    const { engineBtn, engineIcon, engineList, input } = this.#refs;

    engineIcon.replaceChildren(createEngineIcon(current));
    engineBtn.title = `当前：${current.name}，点击切换搜索引擎`;
    input.placeholder = `在 ${current.name} 中搜索，或输入网址`;

    engineList.replaceChildren(...this.#engines.engines.map((engine) => {
      const selected = engine.id === current.id;
      return h(
        "button",
        {
          type: "button",
          role: "option",
          class: `menu__item${selected ? " is-selected" : ""}`,
          "aria-selected": String(selected),
          onClick: () => {
            this.#engines.select(engine.id);
            this.#setMenuOpen(false);
            input.focus();
          }
        },
        createEngineIcon(engine),
        // 自定义引擎名称来自用户输入，必须以文本节点落地
        h("span", { class: "menu__label", text: engine.name }),
        selected ? icon("check", 15) : null
      );
    }));
  }
}
