/** 快捷方式的数据规则（纯函数）。数据结构：{ id, name, url } */
import { clampText } from "../../lib/text.js";
import { isValidHttpUrl, normalizeUrl } from "../../lib/url.js";

/** 输入框允许的名称长度 */
export const NAME_MAX = 25;
/** 存储中允许的名称长度（导入的旧备份可能比输入框上限长） */
export const STORED_NAME_MAX = 200;
export const URL_MAX = 4096;

export const DEFAULT_SHORTCUTS = Object.freeze([
  { id: "s1", name: "GitHub", url: "https://github.com" },
  { id: "s2", name: "哔哩哔哩", url: "https://www.bilibili.com" },
  { id: "s3", name: "掘金", url: "https://juejin.cn" },
  { id: "s4", name: "知乎", url: "https://www.zhihu.com" },
  { id: "s5", name: "V2EX", url: "https://www.v2ex.com" },
  { id: "s6", name: "少数派", url: "https://sspai.com" }
]);

let idSeed = 0;

/** 生成不与现有 id 冲突的快捷方式 id */
export function createShortcutId(takenIds) {
  const taken = new Set(takenIds);
  let id;
  do {
    idSeed += 1;
    id = `s_${Date.now().toString(36)}_${idSeed}`;
  } while (taken.has(id));
  return id;
}

/**
 * 清洗快捷方式列表：过滤脏条目、补全协议头、修复重复 id。
 * 重复 id 会让「删除这张卡片」落到另一张卡片上，必须提前消除。
 */
export function sanitizeShortcuts(raw) {
  if (!Array.isArray(raw)) return [];
  const usedIds = new Set();
  const result = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const name = clampText(typeof item.name === "string" ? item.name.trim() : "", STORED_NAME_MAX);
    const url = normalizeUrl(item.url);
    if (!name || !url) continue;
    let id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id || usedIds.has(id)) id = createShortcutId(usedIds);
    usedIds.add(id);
    result.push({ id, name, url });
  }
  return result;
}

/**
 * 校验「添加 / 编辑快捷方式」表单。名称留空时用网址当名称，保证总能保存。
 * @returns {{ ok: true, value: { name: string, url: string } } | { ok: false, error: string }}
 */
export function validateShortcutInput({ name, url }) {
  const rawUrl = String(url || "").trim();
  if (!rawUrl) return { ok: false, error: "请填写网站地址" };
  const normalized = normalizeUrl(rawUrl);
  if (!isValidHttpUrl(normalized)) {
    return { ok: false, error: "网址格式不正确，例如 example.com 或 https://example.com" };
  }
  if (normalized.length > URL_MAX) return { ok: false, error: `网址过长（最多 ${URL_MAX} 个字符）` };
  const cleanName = clampText(String(name || ""), NAME_MAX, { collapseWhitespace: true })
    || clampText(normalized, NAME_MAX);
  return { ok: true, value: { name: cleanName, url: normalized } };
}

/**
 * 把一批删除记录按原位置插回列表（返回新数组）。
 * 记录结构：{ item, anchorId, index } —— anchorId 是删除时排在它前面的快捷方式，
 * 比纯下标更经得住连续多次删除。按删除的逆序回插，相对顺序与删除前一致。
 */
export function restoreRemoved(list, records) {
  const result = [...list];
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const { item, anchorId, index } = records[i];
    if (result.some((existing) => existing.id === item.id)) continue;
    const anchorIndex = anchorId ? result.findIndex((existing) => existing.id === anchorId) : -1;
    const position = anchorIndex !== -1 ? anchorIndex + 1 : Math.min(index, result.length);
    result.splice(position, 0, item);
  }
  return result;
}

/**
 * 按给定的 id 顺序重排；ids 里没提到的条目保持原有相对顺序排在后面（数据不会丢）。
 * 顺序没有变化时返回 null。
 */
export function reorderByIds(list, ids) {
  const byId = new Map(list.map((item) => [item.id, item]));
  const ordered = [];
  for (const id of ids) {
    const item = byId.get(id);
    if (!item) continue;
    ordered.push(item);
    byId.delete(id);
  }
  for (const item of list) {
    if (byId.has(item.id)) ordered.push(item);
  }
  const unchanged = ordered.every((item, index) => item === list[index]);
  return unchanged ? null : ordered;
}
