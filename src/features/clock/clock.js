import { collectRefs } from "../../lib/dom.js";
import { pad2 } from "../../lib/text.js";

const WEEKDAYS = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

export function formatTime(date) {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatDate(date) {
  return `${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAYS[date.getDay()]}`;
}

/** 时钟与日期。只显示到分钟，所以对齐到每分钟的整点刷新一次即可。 */
export class Clock {
  #refs;
  #timer = null;

  /** @param {HTMLElement} root 内含 data-ref="time" 与 data-ref="date" */
  constructor(root) {
    this.#refs = collectRefs(root);
  }

  start() {
    this.#tick();
    // 标签页从后台切回来时定时器可能被节流过，立即校准一次
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) this.#tick();
    });
  }

  #tick() {
    const now = new Date();
    this.#refs.time.textContent = formatTime(now);
    this.#refs.time.dateTime = now.toISOString();
    this.#refs.date.textContent = formatDate(now);

    clearTimeout(this.#timer);
    const untilNextMinute = 60000 - (now.getSeconds() * 1000 + now.getMilliseconds());
    this.#timer = setTimeout(() => this.#tick(), untilNextMinute + 20);
  }
}
