import { h } from "../../lib/dom.js";
import { createLetterBadge } from "../../ui/letter-badge.js";

/** 引擎图标：内置引擎用品牌 SVG，自定义引擎用本地字母徽章（零网络请求） */
export function createEngineIcon(engine) {
  const wrapper = h("span", { class: "engine-icon" });
  // engine.icon 只可能来自 builtin-engines.js 里写死的常量，可以安全地用 innerHTML
  if (engine.icon) wrapper.innerHTML = engine.icon;
  else wrapper.append(createLetterBadge(engine.name));
  return wrapper;
}
