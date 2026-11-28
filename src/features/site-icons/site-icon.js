import { h } from "../../lib/dom.js";
import { hostnameOf } from "../../lib/url.js";
import { createLetterBadge } from "../../ui/letter-badge.js";

/**
 * 根据缓存条目生成站点图标元素：
 * 有缓存用本地 data URL 图片（渲染不产生任何网络请求），否则用名称首字徽章。
 *
 * @param {{ name: string, url: string }} site
 * @param {object | null} entry IconService.get() 的返回值
 * @param {{ onBroken?: (dataUrl: string) => void }} options 缓存图片解码失败时回调
 */
export function createSiteIcon(site, entry, { onBroken } = {}) {
  if (entry && entry.status === "ok") {
    const img = h("img", {
      class: "site-icon",
      alt: "",
      decoding: "async",
      src: entry.dataUrl,
      attrs: { draggable: "false" }
    });
    img.addEventListener("error", () => onBroken?.(entry.dataUrl), { once: true });
    return img;
  }
  const label = String(site.name || "").trim() || hostnameOf(site.url);
  return createLetterBadge(label);
}
