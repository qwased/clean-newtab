import { clampText } from "../../lib/text.js";
import { toHttpUrl } from "../../lib/url.js";
import { fetchPageTitle } from "./page-title.js";
import { NAME_MAX } from "./shortcut-model.js";

const DEBOUNCE_MS = 650;

/**
 * 标题自动填充：用户填完网址后，读取该网页的标题填进名称框。
 *
 * 原则是「绝不覆盖用户自己写的名称」：只有名称框为空、或里面仍是上一次自动填入的内容时才会填。
 */
export class TitleAutofill {
  #nameInput;
  #urlInput;
  #hint;
  #isActive;
  #onFilled;
  /** 上一次自动填进名称框的内容 */
  #filledName = "";
  /** 上一次取过标题的网址，同一个网址不重复请求 */
  #fetchedUrl = "";
  #timer = null;
  #abort = null;
  /** 请求序号：每次取消 / 发起都递增，过期的请求结果据此作废 */
  #seq = 0;

  /**
   * @param {{
   *   nameInput: HTMLInputElement, urlInput: HTMLInputElement, hint: HTMLElement,
   *   isActive: () => boolean,   所在弹窗是否还开着
   *   onFilled: () => void       名称被自动填入后回调
   * }} options
   */
  constructor({ nameInput, urlInput, hint, isActive, onFilled }) {
    this.#nameInput = nameInput;
    this.#urlInput = urlInput;
    this.#hint = hint;
    this.#isActive = isActive;
    this.#onFilled = onFilled;

    urlInput.addEventListener("input", () => {
      // 网址一变，上次自动填的标题就不可信了，先清掉（用户手填的名称不动）
      if (this.#filledName && nameInput.value.trim() === this.#filledName) {
        nameInput.value = "";
        this.#filledName = "";
        this.#fetchedUrl = "";
        this.#setHint("");
      }
      this.#schedule(DEBOUNCE_MS);
    });
    urlInput.addEventListener("blur", () => this.#schedule(0));
    nameInput.addEventListener("input", () => {
      // 用户开始自己写名称：不再让在途的结果覆盖它
      if (!this.#canReplaceName()) {
        this.#cancel();
        this.#setHint("");
      }
    });
  }

  /** 打开 / 关闭弹窗时调用：取消在途请求并清空状态 */
  reset() {
    this.#cancel();
    this.#filledName = "";
    this.#fetchedUrl = "";
    this.#setHint("");
  }

  #canReplaceName() {
    const current = this.#nameInput.value.trim();
    return current === "" || current === this.#filledName;
  }

  #cancel() {
    clearTimeout(this.#timer);
    this.#timer = null;
    this.#abort?.abort();
    this.#abort = null;
    this.#seq += 1;
  }

  #schedule(delayMs) {
    clearTimeout(this.#timer);
    this.#timer = null;
    if (!this.#isActive()) return;
    const url = toHttpUrl(this.#urlInput.value);
    if (!url || url === this.#fetchedUrl || !this.#canReplaceName()) return;

    if (delayMs <= 0) this.#run(url);
    else this.#timer = setTimeout(() => this.#run(url), delayMs);
  }

  async #run(url) {
    this.#cancel();
    const seq = this.#seq;
    const abort = new AbortController();
    this.#abort = abort;
    this.#fetchedUrl = url;
    this.#setHint("正在获取网站标题…", "pending");

    const title = await fetchPageTitle(url, abort.signal);

    // 期间网址改了、弹窗关了、或用户自己填了名称：丢弃这次结果
    if (seq !== this.#seq || !this.#isActive()) return;
    this.#abort = null;
    if (!title) {
      this.#setHint("未能获取标题，保存时将使用网址", "error");
      return;
    }
    if (!this.#canReplaceName()) {
      this.#setHint("");
      return;
    }
    this.#filledName = clampText(title, NAME_MAX, { collapseWhitespace: true });
    this.#nameInput.value = this.#filledName;
    this.#setHint("已自动填入网站标题，可自行修改", "success");
    this.#onFilled();
  }

  #setHint(text, tone = "") {
    this.#hint.textContent = text;
    this.#hint.hidden = !text;
    this.#hint.className = `hint${tone ? ` is-${tone}` : ""}`;
  }
}
