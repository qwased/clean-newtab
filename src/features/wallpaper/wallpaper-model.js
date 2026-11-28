/**
 * 壁纸的数据规则（纯函数）。
 *
 * 数据源：niumoo/bing-wallpaper 仓库里的 bing-wallpaper.md，每行一张必应每日壁纸：
 *   2025-03-05 | [标题 (© 作者)](https://cn.bing.com/th?id=OHR.Name_ZH-CN123_UHD.jpg&…)
 *
 * 索引条目 Entry：{ id, date: "YYYY-MM-DD", title, year: "YYYY", month: "MM" }
 */
import { clampText, pad2 } from "../../lib/text.js";

export const INDEX_URLS = Object.freeze([
  "https://raw.githubusercontent.com/niumoo/bing-wallpaper/main/bing-wallpaper.md",
  "https://cdn.jsdelivr.net/gh/niumoo/bing-wallpaper@main/bing-wallpaper.md"
]);
/** 少于这个数量说明下载到的不是索引文件（错误页、被截断） */
export const INDEX_MIN_ENTRIES = 10;
export const INDEX_TTL_MS = 12 * 60 * 60 * 1000;
export const ROTATION_INTERVAL_MS = 24 * 60 * 60 * 1000;

export const FILE_PATTERN = /^bing-\d{4}-\d{2}-\d{2}\.jpg$/;
const ID_PATTERN = /^OHR\.[A-Za-z0-9._-]+_UHD\.jpg$/;
const YEAR_PATTERN = /^\d{4}$/;
const TITLE_MAX = 120;

export const DEFAULT_RANDOM = Object.freeze({ enabled: false, startYear: "", endYear: "", lastChangedAt: 0 });

const byDateDesc = (a, b) => b.date.localeCompare(a.date);

function decodeEntities(text) {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

/** 解析索引文件，返回按日期降序排列的条目（重复的图片只保留第一次出现） */
export function parseIndexMarkdown(markdown) {
  const linePattern = /^(\d{4}-\d{2}-\d{2})\s*\|\s*\[([^\]]*)\]\(https:\/\/cn\.bing\.com\/th\?id=([^&)\s]+)[^)]*\)\s*$/gm;
  const entries = [];
  const seen = new Set();
  for (const [, date, rawTitle, rawId] of String(markdown ?? "").matchAll(linePattern)) {
    let id;
    try {
      id = decodeURIComponent(rawId);
    } catch {
      continue;
    }
    if (!ID_PATTERN.test(id) || seen.has(id)) continue;
    seen.add(id);
    entries.push({
      id,
      date,
      title: clampText(decodeEntities(rawTitle).trim(), TITLE_MAX) || date,
      year: date.slice(0, 4),
      month: date.slice(5, 7)
    });
  }
  return entries.sort(byDateDesc);
}

/** 校验本地缓存里的索引条目，过滤脏数据 */
export function sanitizeIndexEntries(list) {
  if (!Array.isArray(list)) return [];
  const entries = [];
  const seen = new Set();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const date = typeof raw.date === "string" ? raw.date.trim() : "";
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !ID_PATTERN.test(id) || seen.has(id)) continue;
    seen.add(id);
    entries.push({
      id,
      date,
      title: clampText(typeof raw.title === "string" ? raw.title : "", TITLE_MAX) || date,
      year: date.slice(0, 4),
      month: date.slice(5, 7)
    });
  }
  return entries.sort(byDateDesc);
}

/** 校验「当前壁纸」记录；无效时返回 null（视为未设置壁纸） */
export function sanitizeRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  const file = typeof raw.file === "string" ? raw.file.trim() : "";
  if (!FILE_PATTERN.test(file)) return null;
  const date = file.slice(5, 15);
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    date,
    title: clampText(typeof raw.title === "string" ? raw.title : "", TITLE_MAX) || date,
    file,
    savedAt: Number(raw.savedAt) || 0
  };
}

/** 校验随机 / 轮换设置：年份为空表示不限；起止颠倒时自动交换 */
export function sanitizeRandom(raw) {
  const source = raw && typeof raw === "object" ? raw : DEFAULT_RANDOM;
  const year = (value) => (typeof value === "string" && YEAR_PATTERN.test(value.trim()) ? value.trim() : "");
  let startYear = year(source.startYear);
  let endYear = year(source.endYear);
  if (startYear && endYear && startYear > endYear) [startYear, endYear] = [endYear, startYear];
  return {
    enabled: Boolean(source.enabled),
    startYear,
    endYear,
    lastChangedAt: Number(source.lastChangedAt) || 0
  };
}

/** 只保留落在年份范围内（含边界）的条目；空串表示该侧不限 */
export function filterByYears(entries, startYear, endYear) {
  return entries.filter((entry) => (!startYear || entry.year >= startYear) && (!endYear || entry.year <= endYear));
}

/** 随机挑一张，尽量避开当前这张；只有一张候选时才允许重复。没有候选返回 null */
export function pickRandom(entries, currentId = "", random = Math.random) {
  if (!entries.length) return null;
  const others = entries.filter((entry) => entry.id !== currentId);
  const pool = others.length ? others : entries;
  return pool[Math.floor(random() * pool.length)];
}

/** 缩略图与 4K 原图地址 */
export function imageUrls(entry) {
  const id = encodeURIComponent(entry.id);
  return {
    thumb: `https://cn.bing.com/th?id=${id}&pid=hp&w=384&h=216&rs=1&c=4`,
    image: `https://cn.bing.com/th?id=${id}&rf=LaDigue_UHD.jpg&pid=hp&w=3840&h=2160&rs=1&c=4`
  };
}

export function fileNameFor(entry) {
  return `bing-${entry.date}.jpg`;
}

/** 是否到了自动更换的时间：已开启，且从未更换过或距上次已满 24 小时 */
export function isRotationDue(settings, now = Date.now()) {
  if (!settings.enabled) return false;
  return !settings.lastChangedAt || now - settings.lastChangedAt >= ROTATION_INTERVAL_MS;
}

/** 索引里出现过的年份，降序 */
export function yearsOf(entries) {
  return [...new Set(entries.map((entry) => entry.year))].sort().reverse();
}

/** 某一年里出现过的月份，降序 */
export function monthsOf(entries, year) {
  return [...new Set(entries.filter((entry) => entry.year === year).map((entry) => entry.month))].sort().reverse();
}

/** 随机范围的文字描述 */
export function describeRange({ startYear, endYear }) {
  if (!startYear && !endYear) return "全部年份";
  if (startYear && endYear) return startYear === endYear ? `${startYear} 年` : `${startYear}—${endYear} 年`;
  return startYear ? `${startYear} 年及以后` : `${endYear} 年及以前`;
}

/** 时间戳 → "MM-DD HH:mm" */
export function formatDateTime(timestamp) {
  const date = new Date(timestamp);
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}
