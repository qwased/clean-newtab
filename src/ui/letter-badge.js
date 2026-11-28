import { h } from "../lib/dom.js";
import { hashText, initialOf } from "../lib/text.js";

/**
 * 字母徽章用的低饱和自然色：鼠尾草绿、陶土、雾蓝、苔藓、暮紫、赭石、青灰、干玫瑰。
 * 颜色由文字哈希稳定决定，同一个名字永远是同一个颜色。
 */
const PALETTE = [
  "#6f9382",
  "#b98b6c",
  "#7b91ab",
  "#8a9a5b",
  "#8f84a8",
  "#c2975a",
  "#5f8f93",
  "#b07a7a"
];

/**
 * 字母徽章：没有图标时的统一兜底（站点图标、自定义搜索引擎）。
 * @param {string} label 取首字符显示
 * @param {string} seed  决定颜色，默认与 label 相同
 */
export function createLetterBadge(label, seed = label) {
  return h("span", {
    class: "letter-badge",
    text: initialOf(label),
    style: { backgroundColor: PALETTE[hashText(seed) % PALETTE.length] }
  });
}
