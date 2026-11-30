import { fillSelect, h } from "../../lib/dom.js";
import { formatBytes } from "../../lib/text.js";
import { confirmDialog } from "../../ui/confirm.js";
import { Dialog } from "../../ui/dialog.js";
import {
  ROTATION_INTERVAL_MS,
  describeRange,
  formatDateTime,
  imageUrls,
  monthsOf,
  yearsOf
} from "./wallpaper-model.js";

const TEMPLATE = `
  <div class="wp-current" data-ref="currentBar" hidden>
    <div class="wp-current__text">
      <span class="hint">当前壁纸</span>
      <span class="wp-current__title" data-ref="currentTitle"></span>
    </div>
    <button type="button" class="btn btn--danger-ghost btn--sm" data-ref="clearBtn">恢复默认背景</button>
  </div>

  <section class="section">
    <h3 class="section__title">随机</h3>
    <div class="wp-row">
      <button type="button" class="btn btn--primary btn--sm" data-ref="randomBtn">
        <i data-icon="shuffle" data-size="14"></i><span>随机换一张</span>
      </button>
      <label class="inline-field">从 <select class="select select--sm" data-ref="startSelect"></select></label>
      <label class="inline-field">到 <select class="select select--sm" data-ref="endSelect"></select></label>
      <label class="switch wp-row__end">
        <input type="checkbox" data-ref="autoToggle">
        <span class="switch__track" aria-hidden="true"></span>
        <span>每 24 小时自动更换</span>
      </label>
    </div>
    <p class="hint" data-ref="randomHint"></p>
  </section>

  <section class="section">
    <h3 class="section__title">浏览</h3>
    <div class="wp-row">
      <select class="select select--sm" data-ref="yearSelect" aria-label="年份"></select>
      <select class="select select--sm" data-ref="monthSelect" aria-label="月份"></select>
      <button type="button" class="icon-btn icon-btn--plain icon-btn--sm" data-ref="reloadBtn"
              title="重新加载壁纸列表" aria-label="重新加载壁纸列表">
        <i data-icon="refresh" data-size="15"></i>
      </button>
      <span class="hint wp-row__end" data-ref="count"></span>
    </div>
    <p class="status" data-ref="status" role="status"></p>
    <div class="wp-grid" data-ref="grid"></div>
  </section>

  <footer class="wp-footer">
    <span class="hint">
      图片来自必应每日壁纸，由
      <a href="https://github.com/niumoo/bing-wallpaper" target="_blank" rel="noopener noreferrer">niumoo/bing-wallpaper</a>
      整理 · <span data-ref="cacheInfo"></span>
    </span>
    <button type="button" class="btn btn--ghost btn--sm" data-ref="cleanBtn">清理旧壁纸</button>
  </footer>`;

/** 壁纸弹窗：按年月浏览并选择壁纸、随机更换、自动更换设置、本地缓存清理。 */
export class WallpaperDialog {
  #wallpaper;
  #toast;
  #dialog;
  /** 浏览区当前选中的年、月 */
  #year = "";
  #month = "";

  /**
   * @param {{
   *   wallpaper: import("./wallpaper-service.js").WallpaperService,
   *   toast: import("../../ui/toast.js").Toast
   * }} deps
   */
  constructor({ wallpaper, toast }) {
    this.#wallpaper = wallpaper;
    this.#toast = toast;
    this.#dialog = new Dialog({ title: "壁纸", className: "dialog--wallpaper", content: TEMPLATE });
    this.#bind();
  }

  open() {
    this.#renderCurrent();
    this.#renderSettings();
    this.#dialog.open();
    this.#renderCacheInfo();
    if (this.#wallpaper.index.entries) this.#renderBrowser();
    else this.#loadIndex();
  }

  #bind() {
    const refs = this.#dialog.refs;

    refs.clearBtn.addEventListener("click", () => this.#clear());
    refs.randomBtn.addEventListener("click", () => this.#randomize());
    refs.autoToggle.addEventListener("change", () => this.#toggleRotation(refs.autoToggle.checked));
    const changeRange = () => this.#wallpaper.setRange(refs.startSelect.value, refs.endSelect.value);
    refs.startSelect.addEventListener("change", changeRange);
    refs.endSelect.addEventListener("change", changeRange);

    refs.yearSelect.addEventListener("change", () => {
      this.#year = refs.yearSelect.value;
      this.#renderBrowser();
    });
    refs.monthSelect.addEventListener("change", () => {
      this.#month = refs.monthSelect.value;
      this.#renderGrid();
    });
    refs.reloadBtn.addEventListener("click", () => this.#loadIndex({ force: true }));
    refs.grid.addEventListener("click", (event) => {
      const card = event.target.closest(".wp-card");
      if (card) this.#pick(card);
    });
    refs.cleanBtn.addEventListener("click", () => this.#cleanFiles());

    this.#wallpaper.on("change", () => {
      if (!this.#dialog.isOpen) return;
      this.#renderCurrent();
      this.#markActiveCard();
      this.#renderCacheInfo();
    });
    this.#wallpaper.on("settings", () => {
      if (this.#dialog.isOpen) this.#renderSettings();
    });
    this.#dialog.onClose(() => {
      // 关闭弹窗后释放缩略图卡片与图片节点，避免常驻数百个 DOM 节点
      refs.grid.replaceChildren();
      if (!this.#wallpaper.settings.enabled) {
        this.#wallpaper.index.release();
      }
    });
  }

  // ---------- 操作 ----------

  async #loadIndex({ force = false } = {}) {
    this.#setStatus(force ? "正在重新加载壁纸列表…" : "正在加载壁纸列表…", "pending");
    try {
      const { stale } = await this.#wallpaper.index.load({ force });
      if (!this.#dialog.isOpen) return;
      this.#renderBrowser();
      this.#renderSettings();
      if (stale) this.#setStatus("网络不可用，显示的是本地缓存的壁纸列表", "pending");
    } catch (err) {
      if (!this.#dialog.isOpen) return;
      this.#setStatus(err.message, "error");
    }
  }

  async #pick(card) {
    const entry = this.#wallpaper.index.entries?.find((item) => item.id === card.dataset.id);
    if (!entry) return;
    card.classList.add("is-loading");
    this.#setStatus(`正在下载 ${entry.date} 的 4K 壁纸…`, "pending");
    const result = await this.#wallpaper.apply(entry);
    card.classList.remove("is-loading");
    if (result.ok) this.#setStatus(`已设为壁纸：${entry.date} · ${entry.title}`, "success");
    else this.#setStatus(result.error, "error");
  }

  async #randomize() {
    const { randomBtn } = this.#dialog.refs;
    randomBtn.disabled = true;
    this.#setStatus("正在随机挑选壁纸…", "pending");
    const result = await this.#wallpaper.randomize();
    randomBtn.disabled = false;
    if (result.ok) this.#setStatus(`已设为壁纸：${result.entry.date} · ${result.entry.title}`, "success");
    else this.#setStatus(result.error, "error");
  }

  async #toggleRotation(enabled) {
    const { changedNow } = await this.#wallpaper.setRotationEnabled(enabled);
    if (!enabled) this.#toast.show("已关闭自动更换壁纸");
    else if (changedNow) this.#toast.show("已开启自动更换，并换上了一张新壁纸", { duration: 3500 });
    else this.#toast.show("已开启每 24 小时自动更换壁纸", { duration: 3500 });
  }

  async #clear() {
    const { hadRotation } = await this.#wallpaper.clear();
    this.#setStatus("");
    this.#toast.show(hadRotation ? "已恢复默认背景，并关闭了自动更换" : "已恢复默认背景");
  }

  async #cleanFiles() {
    const unused = await this.#wallpaper.listUnusedFiles();
    if (!unused.length) {
      this.#toast.show("没有可以清理的旧壁纸");
      return;
    }
    const confirmed = await confirmDialog({
      title: "清理旧壁纸",
      message: this.#wallpaper.current
        ? `将删除 ${unused.length} 张已下载的旧壁纸，正在使用的这一张会保留。`
        : `将删除全部 ${unused.length} 张已下载的壁纸。`,
      confirmLabel: "清理",
      danger: true
    });
    if (!confirmed) return;
    const { count, bytes } = await this.#wallpaper.cleanUnusedFiles();
    this.#renderCacheInfo();
    this.#toast.show(`已清理 ${count} 张旧壁纸，释放 ${formatBytes(bytes)}`, { duration: 3500 });
  }

  // ---------- 渲染 ----------

  #setStatus(text, tone = "") {
    const { status } = this.#dialog.refs;
    status.textContent = text;
    status.className = `status${tone ? ` is-${tone}` : ""}`;
  }

  #renderCurrent() {
    const { currentBar, currentTitle } = this.#dialog.refs;
    const current = this.#wallpaper.current;
    currentBar.hidden = !current;
    currentTitle.textContent = current ? `${current.date} · ${current.title}` : "";
  }

  /** 随机区：年份范围、自动更换开关与说明 */
  #renderSettings() {
    const { startSelect, endSelect, autoToggle, randomHint } = this.#dialog.refs;
    const settings = this.#wallpaper.settings;
    const years = yearsOf(this.#wallpaper.index.entries ?? []);
    const yearOptions = (selected) => [
      { value: "", label: "不限" },
      // 已保存的年份即使不在当前索引里也要保留为选项，否则下拉会显示成「不限」
      ...[...new Set([...years, selected].filter(Boolean))].sort().reverse()
        .map((year) => ({ value: year, label: `${year} 年` }))
    ];
    fillSelect(startSelect, yearOptions(settings.startYear), settings.startYear);
    fillSelect(endSelect, yearOptions(settings.endYear), settings.endYear);
    autoToggle.checked = settings.enabled;

    const range = `随机范围：${describeRange(settings)}`;
    if (!settings.enabled) randomHint.textContent = range;
    else if (settings.lastChangedAt) {
      const nextAt = formatDateTime(settings.lastChangedAt + ROTATION_INTERVAL_MS);
      randomHint.textContent = `${range} · 下次自动更换约在 ${nextAt}`;
    } else randomHint.textContent = `${range} · 壁纸列表可用后会自动更换一张`;
  }

  /** 浏览区：年份、月份下拉与缩略图 */
  #renderBrowser() {
    const { yearSelect, monthSelect } = this.#dialog.refs;
    const entries = this.#wallpaper.index.entries ?? [];
    const years = yearsOf(entries);
    if (!years.includes(this.#year)) this.#year = years[0] ?? "";
    fillSelect(yearSelect, years.map((year) => ({ value: year, label: `${year} 年` })), this.#year);

    const months = monthsOf(entries, this.#year);
    if (!months.includes(this.#month)) this.#month = months[0] ?? "";
    fillSelect(monthSelect, months.map((month) => ({ value: month, label: `${Number(month)} 月` })), this.#month);

    this.#renderGrid();
  }

  #renderGrid() {
    const { grid, count } = this.#dialog.refs;
    const entries = (this.#wallpaper.index.entries ?? [])
      .filter((entry) => entry.year === this.#year && entry.month === this.#month);
    count.textContent = entries.length ? `共 ${entries.length} 张` : "";
    grid.replaceChildren(...entries.map((entry) => this.#createCard(entry)));
    grid.scrollTop = 0;
    this.#markActiveCard();
    this.#setStatus(entries.length ? "点击缩略图，下载 4K 原图并设为壁纸" : "这个月份没有壁纸");
  }

  #createCard(entry) {
    const thumb = h("img", {
      class: "wp-card__thumb",
      alt: "",
      loading: "lazy",
      decoding: "async",
      referrerPolicy: "no-referrer",
      src: imageUrls(entry).thumb
    });
    // 缩略图加载失败时只留下占位底色，不显示浏览器的破图图标
    thumb.addEventListener("error", () => thumb.remove(), { once: true });
    return h(
      "button",
      { type: "button", class: "wp-card", dataset: { id: entry.id }, title: `${entry.date} ${entry.title}` },
      h("span", { class: "wp-card__frame" }, thumb),
      h("span", { class: "wp-card__date", text: entry.date }),
      h("span", { class: "wp-card__title", text: entry.title })
    );
  }

  #markActiveCard() {
    const activeId = this.#wallpaper.current?.id;
    for (const card of this.#dialog.refs.grid.children) {
      card.classList.toggle("is-active", card.dataset.id === activeId);
    }
  }

  async #renderCacheInfo() {
    const { cacheInfo, cleanBtn } = this.#dialog.refs;
    const files = await this.#wallpaper.listFiles();
    const bytes = files.reduce((sum, file) => sum + file.size, 0);
    cacheInfo.textContent = files.length
      ? `本地已下载 ${files.length} 张（${formatBytes(bytes)}）`
      : "本地还没有下载过壁纸";
    cleanBtn.disabled = files.length === 0;
  }
}
