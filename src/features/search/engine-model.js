/**
 * 搜索引擎的数据规则（纯函数，无副作用）。
 *
 * 三份持久化数据共同决定引擎列表：
 *   customEngines  用户自定义引擎 [{ id, name, searchUrl }]
 *   enginePrefs    { order: 展示顺序的 id 列表, removed: 被删除的内置引擎 id }
 *   内置引擎       见 builtin-engines.js
 */
import { isLocalHostname, isValidHttpUrl, normalizeUrl } from "../../lib/url.js";
import { BUILTIN_ENGINES, BUILTIN_ENGINE_IDS } from "./builtin-engines.js";

export const ENGINE_NAME_MAX = 24;
export const CUSTOM_ID_PREFIX = "custom:";
export const EMPTY_PREFS = Object.freeze({ order: [], removed: [] });

/** 名称整理：合并空白、去首尾空格，按 Unicode 字符截断 */
export function normalizeEngineName(raw) {
  const text = String(raw == null ? "" : raw).replace(/\s+/g, " ").trim();
  const chars = Array.from(text);
  return chars.length > ENGINE_NAME_MAX ? chars.slice(0, ENGINE_NAME_MAX).join("") : text;
}

/** 校验并规范化搜索地址：只接受 http(s)；%s / {query} 占位符原样保留。无效返回空串 */
export function normalizeSearchUrl(rawUrl) {
  const text = String(rawUrl == null ? "" : rawUrl).trim();
  // 地址里出现空白基本是误输入（new URL 会把空格塞进主机名）
  if (!text || /\s/.test(text)) return "";
  const normalized = normalizeUrl(text);
  if (!isValidHttpUrl(normalized)) return "";
  const host = new URL(normalized).hostname;
  const isIpv6 = host.startsWith("[") && host.endsWith("]");
  // 本地 / 内网地址允许不带点；其余必须像正常域名，挡掉「https://随便写」这类输入
  if (!isIpv6 && !isLocalHostname(host) && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host)) return "";
  return normalized;
}

/** 把关键词拼进搜索地址：优先替换占位符，否则追加到末尾 */
export function buildSearchUrl(searchUrl, query) {
  const encoded = encodeURIComponent(String(query == null ? "" : query));
  const template = String(searchUrl || "");
  if (template.includes("%s")) return template.split("%s").join(encoded);
  if (template.includes("{query}")) return template.split("{query}").join(encoded);
  return template + encoded;
}

export function createCustomEngineId(takenIds) {
  const taken = new Set(takenIds);
  let seed = 0;
  let id;
  do {
    seed += 1;
    id = `${CUSTOM_ID_PREFIX}${Date.now().toString(36)}${seed.toString(36)}`;
  } while (taken.has(id));
  return id;
}

/** 清洗自定义引擎：过滤脏条目，修复重复 id（含与内置撞名的 id），去掉重名 */
export function sanitizeCustomEngines(raw) {
  if (!Array.isArray(raw)) return [];
  const usedIds = new Set(BUILTIN_ENGINE_IDS);
  const usedNames = new Set();
  const result = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const name = normalizeEngineName(item.name);
    const searchUrl = normalizeSearchUrl(item.searchUrl);
    if (!name || !searchUrl || usedNames.has(name)) continue;
    let id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id || usedIds.has(id)) id = createCustomEngineId(usedIds);
    usedIds.add(id);
    usedNames.add(name);
    result.push({ id, name, searchUrl });
  }
  return result;
}

/**
 * 清洗引擎偏好：只保留真实存在的 id，把新出现的引擎补到末尾，并保证至少剩一个引擎。
 * raw 为空（首次使用）时得到「内置在前、自定义在后」的默认顺序。
 */
export function sanitizeEnginePrefs(raw, customEngines = []) {
  const builtinSet = new Set(BUILTIN_ENGINE_IDS);
  const rawRemoved = raw && Array.isArray(raw.removed) ? raw.removed : [];
  let removed = [...new Set(rawRemoved.filter((id) => typeof id === "string" && builtinSet.has(id)))];

  let visible = BUILTIN_ENGINE_IDS
    .filter((id) => !removed.includes(id))
    .concat(customEngines.map((engine) => engine.id));
  // 兜底：存储被改坏导致一个引擎都不剩时，恢复全部内置引擎
  if (!visible.length) {
    removed = [];
    visible = [...BUILTIN_ENGINE_IDS];
  }

  const visibleSet = new Set(visible);
  const rawOrder = raw && Array.isArray(raw.order) ? raw.order : [];
  const order = [...new Set(rawOrder.filter((id) => typeof id === "string" && visibleSet.has(id)))];
  for (const id of visible) {
    if (!order.includes(id)) order.push(id);
  }
  return { order, removed };
}

/**
 * 按偏好顺序生成运行期引擎列表。
 * @returns {{ id: string, name: string, searchUrl: string, custom: boolean, icon: string | null }[]}
 *   icon 为内置引擎的 SVG 源码；自定义引擎为 null（界面用字母徽章）
 */
export function buildEngineList(customEngines, prefs) {
  const builtinById = new Map(BUILTIN_ENGINES.map((engine) => [engine.id, engine]));
  const customById = new Map(customEngines.map((engine) => [engine.id, engine]));
  const list = [];
  for (const id of prefs.order) {
    const builtin = builtinById.get(id);
    if (builtin) {
      list.push({ ...builtin, custom: false });
      continue;
    }
    const custom = customById.get(id);
    if (custom) list.push({ ...custom, custom: true, icon: null });
  }
  return list;
}

/**
 * 校验「添加搜索引擎」表单。
 * @returns {{ ok: true, value: { name: string, searchUrl: string } } | { ok: false, error: string }}
 */
export function validateNewEngine({ name, url }, customEngines) {
  const cleanName = String(name || "").replace(/\s+/g, " ").trim();
  const rawUrl = String(url || "").trim();
  if (!cleanName) return { ok: false, error: "请填写搜索引擎名称" };
  if (Array.from(cleanName).length > ENGINE_NAME_MAX) {
    return { ok: false, error: `名称最多 ${ENGINE_NAME_MAX} 个字符` };
  }
  if (customEngines.some((engine) => engine.name.toLowerCase() === cleanName.toLowerCase())) {
    return { ok: false, error: "已存在同名搜索引擎" };
  }
  if (!rawUrl) return { ok: false, error: "请填写搜索地址" };
  const searchUrl = normalizeSearchUrl(rawUrl);
  if (!searchUrl) return { ok: false, error: "搜索地址需要是 http(s) 开头的有效网址" };
  return { ok: true, value: { name: cleanName, searchUrl } };
}

/** 把 id 在顺序表里上移 / 下移一位；到头了或找不到时返回 null */
export function moveInOrder(order, id, direction) {
  const index = order.indexOf(id);
  const target = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || target < 0 || target >= order.length) return null;
  const next = [...order];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/**
 * 启动 / 回退时该选哪个引擎：
 * 本次会话手动选过的 > 用户指定的默认引擎 > 最后一次使用的 > 列表第一个
 */
export function pickEngineId(availableIds, { sessionId = "", defaultId = "", lastId = "" } = {}) {
  for (const candidate of [sessionId, defaultId, lastId]) {
    if (typeof candidate === "string" && candidate && availableIds.includes(candidate)) return candidate;
  }
  return availableIds[0] || "";
}
