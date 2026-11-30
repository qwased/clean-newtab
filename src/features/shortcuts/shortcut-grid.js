import { h, reconcileChildren } from "../../lib/dom.js";
import { openInNewTab } from "../../lib/net.js";
import { originOf, toHttpUrl } from "../../lib/url.js";
import { DragSort } from "../../ui/drag-sort.js";
import { icon } from "../../ui/icons.js";
import { createSiteIcon } from "../site-icons/site-icon.js";

/**
 * 快捷方式网格：渲染卡片，处理点击 / 右键 / 整理模式 / 拖拽排序。
 *
 * 卡片是真正的链接（<a href>）：普通点击、Ctrl/⌘ 点击、中键点击都交给浏览器原生处理，
 * 这里只接管需要特殊行为的情况（整理模式、Shift 点击、无效网址）。
 */
export class ShortcutGrid {
  #root;
  #shortcuts;
  #icons;
  #toast;
  #remover;
  #contextMenu;
  #editToggle;
  #onAdd;
  #onEdit;
  #sorter;
  #addButton;
  #abort = new AbortController();
  #unsubShortcuts = null;
  #unsubIcons = null;
  /** id -> { el, signature }，重绘时复用没变化的卡片 */
  #cards = new Map();
  #editing = false;

  /**
   * @param {HTMLElement} root newtab.html 里的 #shortcuts
   * @param {{
   *   shortcuts: import("./shortcut-service.js").ShortcutService,
   *   icons: import("../site-icons/icon-service.js").IconService,
   *   toast: import("../../ui/toast.js").Toast,
   *   remover: import("./shortcut-remover.js").ShortcutRemover,
   *   contextMenu: import("../../ui/context-menu.js").ContextMenu,
   *   editToggle?: HTMLButtonElement | null,   工具栏上的「整理」按钮（可选，统一编辑模式下传 null）
   *   onAdd: () => void,
   *   onEdit: (id: string) => void,
   *   config?: object | null
   * }} deps
   */
  constructor(root, { shortcuts, icons, toast, remover, contextMenu, editToggle = null, onAdd, onEdit, config = null }) {
    this.#root = root;
    this.#shortcuts = shortcuts;
    this.#icons = icons;
    this.#toast = toast;
    this.#remover = remover;
    this.#contextMenu = contextMenu;
    this.#editToggle = editToggle;
    this.#onAdd = onAdd;
    this.#onEdit = onEdit;

    root.hidden = false;
    if (config) this.applyConfig(config);

    this.#addButton = h(
      "button",
      { type: "button", class: "shortcut shortcut--add", title: "添加快捷方式", onClick: () => this.#onAdd() },
      h("span", { class: "shortcut__tile" }, icon("plus", 22)),
      h("span", { class: "shortcut__name", text: "添加" })
    );
    this.#sorter = new DragSort(root, {
      itemSelector: ".shortcut[data-id]",
      ignoreSelector: ".shortcut__badge",
      isEnabled: () => this.#editing,
      getId: (el) => el.dataset.id,
      onDrop: (ids) => this.#reorder(ids)
    });

    this.#bind();
    this.#render();
  }

  /** 应用快捷方式网格的尺寸与样式配置 */
  applyConfig(config) {
    const widthPct = Number.isFinite(Number(config?.size?.widthPct)) ? Number(config.size.widthPct) : 100;
    const tileSize = Number.isFinite(Number(config?.size?.tileSize)) ? Number(config.size.tileSize) : 60;
    const style = config?.style ?? {};
    const showNames = style.showNames !== false;

    this.#root.style.setProperty("--shortcuts-width-pct", String(widthPct));
    this.#root.style.setProperty("--shortcuts-max-width", `calc(720px * ${widthPct} / 100)`);
    this.#root.style.setProperty("--shortcuts-tile-size", `${tileSize}px`);
    this.#root.dataset.surface = style.surface || "glass";
    this.#root.dataset.radius = style.radius || "lg";
    if (showNames) delete this.#root.dataset.hideNames;
    else this.#root.dataset.hideNames = "true";
    this.#root.dataset.align = style.align || "center";
  }

  /** 切换整理/编辑状态（可由外部 LayoutEditor 或兼容模式下的 editToggle 驱动） */
  setEditing(editing) {
    const next = Boolean(editing);
    if (next === this.#editing) return;
    this.#editing = next;
    this.#root.classList.toggle("is-editing", next);
    if (this.#editToggle) this.#editToggle.setAttribute("aria-pressed", String(next));
    this.#contextMenu.close();
    if (next) {
      this.#remover.beginRound();
      if (this.#editToggle) {
        this.#toast.show("整理模式：拖动排序 · 点击图标编辑 · 点 × 删除", { duration: 5000 });
      }
    } else {
      this.#sorter.cancel();
      this.#remover.endRound();
    }
  }

  /** 卸载视图：退出编辑态、销毁拖拽、释放事件与订阅、清空节点并隐藏根节点 */
  dispose() {
    this.setEditing(false);
    this.#sorter.destroy();
    this.#unsubShortcuts?.();
    this.#unsubShortcuts = null;
    this.#unsubIcons?.();
    this.#unsubIcons = null;
    this.#abort.abort();

    this.#cards.clear();
    this.#root.replaceChildren();
    this.#root.style.removeProperty("--shortcuts-width-pct");
    this.#root.style.removeProperty("--shortcuts-max-width");
    this.#root.style.removeProperty("--shortcuts-tile-size");
    delete this.#root.dataset.surface;
    delete this.#root.dataset.radius;
    delete this.#root.dataset.hideNames;
    delete this.#root.dataset.align;
    this.#root.hidden = true;
  }

  #bind() {
    const { signal } = this.#abort;
    this.#root.addEventListener("click", (event) => this.#onClick(event), { signal });
    this.#root.addEventListener("auxclick", (event) => {
      // 整理模式下中键不应打开网页
      if (this.#editing && event.target.closest(".shortcut__link")) event.preventDefault();
    }, { signal });
    this.#root.addEventListener("contextmenu", (event) => this.#onContextMenu(event), { signal });
    if (this.#editToggle) {
      this.#editToggle.addEventListener("click", () => this.setEditing(!this.#editing), { signal });
    }

    this.#unsubShortcuts = this.#shortcuts.on("change", ({ external }) => {
      if (external) {
        // 列表被其它标签页或导入整体替换：进行中的拖拽与待撤销的删除都已失去意义
        this.#sorter.cancel();
        this.#remover.discard();
      }
      this.#render();
    });
    this.#unsubIcons = this.#icons.on("change", (origin) => this.#refreshIcons(origin));
  }

  // ---------- 交互 ----------

  #onClick(event) {
    const card = event.target.closest(".shortcut[data-id]");
    if (!card) return;
    const id = card.dataset.id;

    const badge = event.target.closest(".shortcut__badge");
    if (badge) {
      if (badge.dataset.action === "remove") this.#remover.remove(id);
      else this.#onEdit(id);
      return;
    }
    if (!event.target.closest(".shortcut__link")) return;

    if (this.#editing) {
      event.preventDefault();
      this.#onEdit(id);
      return;
    }
    const item = this.#shortcuts.find(id);
    const url = item && toHttpUrl(item.url);
    if (!url) {
      event.preventDefault();
      if (item) this.#toast.show(`「${item.name}」的网址无效，请编辑后重新保存`, { duration: 4500 });
      return;
    }
    // 浏览器对 Shift 点击链接的默认行为是开新窗口，这里改成前台新标签页
    if (event.shiftKey) {
      event.preventDefault();
      openInNewTab(url);
    }
  }

  #onContextMenu(event) {
    const card = event.target.closest(".shortcut[data-id]");
    if (!card) return;
    event.preventDefault();
    const item = this.#shortcuts.find(card.dataset.id);
    if (!item) return;
    const url = toHttpUrl(item.url);
    this.#contextMenu.open(event.clientX, event.clientY, [
      url ? { label: "在新标签页打开", icon: "external", onSelect: () => openInNewTab(url) } : null,
      { label: "编辑", icon: "edit", onSelect: () => this.#onEdit(item.id) },
      "divider",
      { label: "删除", icon: "trash", danger: true, onSelect: () => this.#remover.remove(item.id) }
    ].filter(Boolean));
  }

  #reorder(ids) {
    const previousIds = this.#shortcuts.list.map((item) => item.id);
    if (!this.#shortcuts.reorder(ids)) return;
    this.#toast.show("已调整顺序", {
      duration: 6000,
      action: {
        label: "撤销",
        run: () => {
          if (this.#shortcuts.reorder(previousIds)) this.#toast.show("已恢复原来的顺序");
        }
      }
    });
  }

  // ---------- 渲染 ----------

  #render() {
    const next = new Map();
    for (const item of this.#shortcuts.list) {
      const signature = `${item.name}\n${item.url}`;
      const cached = this.#cards.get(item.id);
      next.set(item.id, cached?.signature === signature ? cached : { el: this.#createCard(item), signature });
    }
    this.#cards = next;
    const handle = this.#root.querySelector(":scope > .layout-handle");
    const desired = [...[...next.values()].map((card) => card.el), this.#addButton];
    if (handle) desired.push(handle);
    reconcileChildren(this.#root, desired);
  }

  #createCard(item) {
    const url = toHttpUrl(item.url);
    // 卡片第一次出现时保证图标有缓存；只有完全没有缓存记录的站点才会真的发出请求
    if (url) this.#icons.ensure(url);
    const badge = (action, iconName, label) => h(
      "button",
      {
        type: "button",
        class: `shortcut__badge shortcut__badge--${action}`,
        dataset: { action },
        title: label,
        "aria-label": `${label}「${item.name}」`
      },
      icon(iconName, 12)
    );
    return h(
      "div",
      { class: "shortcut", dataset: { id: item.id } },
      h(
        "a",
        // 网址无效时不设 href，点击时会提示用户去修正
        {
          class: "shortcut__link",
          href: url || null,
          title: `${item.name}\n${item.url}`,
          attrs: { draggable: "false" }
        },
        h("span", { class: "shortcut__tile" }, this.#createIcon(item)),
        h("span", { class: "shortcut__name", text: item.name })
      ),
      badge("edit", "edit", "编辑"),
      badge("remove", "x", "删除")
    );
  }

  #createIcon(item) {
    return createSiteIcon(item, this.#icons.get(item.url), {
      onBroken: (dataUrl) => this.#icons.reportBroken(item.url, dataUrl)
    });
  }

  /** 某个站点的图标缓存变了：只换掉相关卡片里的图标。origin 为 null 表示全部刷新 */
  #refreshIcons(origin) {
    for (const item of this.#shortcuts.list) {
      if (origin && originOf(item.url) !== origin) continue;
      const tile = this.#cards.get(item.id)?.el.querySelector(".shortcut__tile");
      tile?.replaceChildren(this.#createIcon(item));
    }
  }
}
