/**
 * 壁纸背景层：把当前壁纸画到页面上。
 *
 * 有壁纸时给 <html> 加 data-wallpaper 属性，其余的视觉调整（文字投影、玻璃底等）
 * 全部由 CSS 根据这个属性完成。
 */
export class WallpaperLayer {
  #el;
  #wallpaper;

  /**
   * @param {HTMLElement} el newtab.html 里的 #wallpaper
   * @param {{ wallpaper: import("./wallpaper-service.js").WallpaperService }} deps
   */
  constructor(el, { wallpaper }) {
    this.#el = el;
    this.#wallpaper = wallpaper;
    wallpaper.on("change", () => this.#render());
    this.#render();
  }

  async #render() {
    const url = this.#wallpaper.imageUrl;
    if (url) {
      // 先在后台解码好再换上：4K 图解码要几十毫秒，直接换会闪一下空白
      const image = new Image();
      image.src = url;
      await image.decode().catch(() => {});
      // 解码期间壁纸又换了，这次结果作废
      if (url !== this.#wallpaper.imageUrl) return;
    }
    this.#el.style.backgroundImage = url ? `url("${url}")` : "";
    document.documentElement.toggleAttribute("data-wallpaper", Boolean(url));
  }
}
