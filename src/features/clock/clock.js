import { collectRefs } from "../../lib/dom.js";
import { pad2 } from "../../lib/text.js";

const WEEKDAYS = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

export function formatTime(date, showSeconds = false) {
  const base = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  return showSeconds ? `${base}:${pad2(date.getSeconds())}` : base;
}

export function formatDate(date) {
  return `${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAYS[date.getDay()]}`;
}

/** 时钟与日期。按需对齐整分钟或整秒刷新，并支持样式配置与完整卸载。 */
export class Clock {
  #root;
  #refs;
  #timer = null;
  #abort = null;
  #started = false;
  #showSeconds = false;

  /** @param {HTMLElement} root 内含 data-ref="time" 与 data-ref="date" */
  constructor(root, config = null) {
    this.#root = root;
    this.#refs = collectRefs(root);
    if (config) this.applyConfig(config);
  }

  start() {
    this.#abort?.abort();
    this.#abort = new AbortController();
    this.#started = true;
    this.#root.hidden = false;
    this.#tick();
    // 标签页从后台切回来时定时器可能被节流过，立即校准一次
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) this.#tick();
    }, { signal: this.#abort.signal });
  }

  /** 应用时钟的尺寸与样式配置 */
  applyConfig(config) {
    const scale = Number.isFinite(Number(config?.size?.scale)) ? Number(config.size.scale) : 100;
    const style = config?.style ?? {};
    const surface = style.surface || "none";
    const align = style.align || "center";
    const radius = style.radius || "lg";
    const showDate = style.showDate !== false;
    const showSeconds = Boolean(style.showSeconds);

    this.#root.style.setProperty("--clock-scale", String(scale / 100));
    this.#root.dataset.surface = surface;
    this.#root.dataset.align = align;
    this.#root.dataset.radius = radius;
    if (this.#refs.date) this.#refs.date.hidden = !showDate;

    const secondsChanged = this.#showSeconds !== showSeconds;
    this.#showSeconds = showSeconds;
    if (this.#started && secondsChanged) this.#tick();
  }

  /** 卸载视图：清理定时器、事件与文本，并隐藏根节点 */
  dispose() {
    this.#started = false;
    clearTimeout(this.#timer);
    this.#timer = null;
    this.#abort?.abort();
    this.#abort = null;
    this.#showSeconds = false;

    if (this.#refs.time) {
      this.#refs.time.textContent = "";
      this.#refs.time.removeAttribute("datetime");
    }
    if (this.#refs.date) {
      this.#refs.date.textContent = "";
      this.#refs.date.hidden = false;
    }

    this.#root.style.removeProperty("--clock-scale");
    delete this.#root.dataset.surface;
    delete this.#root.dataset.align;
    delete this.#root.dataset.radius;
    this.#root.hidden = true;
  }

  #tick() {
    const now = new Date();
    this.#refs.time.textContent = formatTime(now, this.#showSeconds);
    this.#refs.time.dateTime = now.toISOString();
    if (this.#refs.date) this.#refs.date.textContent = formatDate(now);

    clearTimeout(this.#timer);
    const delay = this.#showSeconds
      ? 1000 - now.getMilliseconds()
      : 60000 - (now.getSeconds() * 1000 + now.getMilliseconds());
    this.#timer = setTimeout(() => this.#tick(), delay + 20);
  }
}
