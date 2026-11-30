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
  #abort = new AbortController();
  #unsubDismiss = null;
  #unsubEngines = null;

  /**
   * @param {HTMLFormElement} root newtab.html 里的 #search
   * @param {{ engines: import("./engine-service.js").EngineService, onManageEngines: () => void, config?: object | null }} deps
   */
  constructor(root, { engines, onManageEngines, config = null }) {
    this.#engines = engines;
    this.#onManage = onManageEngines;
    this.#refs = { root, ...collectRefs(root) };
    root.hidden = false;
    if (config) this.applyConfig(config);
    this.#bind();
    this.#render();
    this.#syncClearButton();
    this.#unsubEngines = engines.on("change", () => this.#render());
  }

  /** 应用搜索栏的尺寸与样式配置 */
  applyConfig(config) {
    const { root } = this.#refs;
    const widthPct = Number.isFinite(Number(config?.size?.widthPct)) ? Number(config.size.widthPct) : 100;
    const height = Number.isFinite(Number(config?.size?.height)) ? Number(config.size.height) : 52;
    const style = config?.style ?? {};

    root.style.setProperty("--search-width-pct", String(widthPct));
    root.style.setProperty("--search-height", `${height}px`);
    root.dataset.surface = style.surface || "glass";
    root.dataset.radius = style.radius || "lg";
    root.dataset.shadow = style.shadow || "sm";
    root.dataset.border = String(style.border !== false);
  }

  /** 卸载搜索栏：释放事件与外部订阅、清空动态节点并隐藏根节点 */
  dispose() {
    this.#setMenuOpen(false);
    this.#abort.abort();
    this.#unsubDismiss?.();
    this.#unsubDismiss = null;
    this.#unsubEngines?.();
    this.#unsubEngines = null;

    const { root, input, clearBtn, engineBtn, engineIcon, engineList } = this.#refs;
    engineList.replaceChildren();
    engineIcon.replaceChildren();
    engineBtn.removeAttribute("title");
    input.placeholder = "";
    clearBtn.hidden = true;

    root.style.removeProperty("--search-width-pct");
    root.style.removeProperty("--search-height");
    delete root.dataset.surface;
    delete root.dataset.radius;
    delete root.dataset.shadow;
    delete root.dataset.border;
    root.hidden = true;
  }

  #bind() {
    const { root, input, clearBtn, engineBtn, menu, manageBtn } = this.#refs;
    const { signal } = this.#abort;

    root.addEventListener("submit", (event) => {
      event.preventDefault();
      this.#submit();
    }, { signal });

    input.addEventListener("input", () => this.#syncClearButton(), { signal });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && input.value) {
        input.value = "";
        this.#syncClearButton();
      }
    }, { signal });
    clearBtn.addEventListener("click", () => {
      input.value = "";
      this.#syncClearButton();
      input.focus();
    }, { signal });

    engineBtn.addEventListener("click", () => this.#setMenuOpen(menu.hidden), { signal });
    manageBtn.addEventListener("click", () => {
      this.#setMenuOpen(false);
      this.#onManage();
    }, { signal });
    this.#unsubDismiss = registerDismissable({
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
