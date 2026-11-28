import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_RANDOM,
  ROTATION_INTERVAL_MS,
  describeRange,
  fileNameFor,
  filterByYears,
  formatDateTime,
  imageUrls,
  isRotationDue,
  monthsOf,
  parseIndexMarkdown,
  pickRandom,
  sanitizeIndexEntries,
  sanitizeRandom,
  sanitizeRecord,
  yearsOf
} from "../../src/features/wallpaper/wallpaper-model.js";

const line = (date, title, id) => `${date} | [${title}](https://cn.bing.com/th?id=${id}&rf=LaDigue_UHD.jpg&pid=hp&w=3840&h=2160&rs=1&c=4)`;

const MARKDOWN = [
  "## Bing Wallpaper",
  "",
  line("2025-03-03", "春日花海 (© 摄影师)", "OHR.SpringFlowers_ZH-CN123_UHD.jpg"),
  line("2025-03-05", "晨雾中的雪山 &amp; 湖泊", "OHR.SnowMountain_ZH-CN456_UHD.jpg"),
  line("2024-12-31", "跨年烟花", "OHR.Fireworks_ZH-CN789_UHD.jpg"),
  line("2024-12-30", "重复的图片", "OHR.Fireworks_ZH-CN789_UHD.jpg"),
  line("2024-12-29", "不是 4K", "OHR.LowRes_ZH-CN000_1920x1080.jpg"),
  "这一行不是壁纸",
  "2024-12-28 | [别的网站](https://example.com/th?id=OHR.Other_UHD.jpg)"
].join("\n");

const entry = (id, date) => ({ id, date, title: date, year: date.slice(0, 4), month: date.slice(5, 7) });
const ENTRIES = [
  entry("OHR.A_UHD.jpg", "2025-03-05"),
  entry("OHR.B_UHD.jpg", "2025-01-10"),
  entry("OHR.C_UHD.jpg", "2024-12-31"),
  entry("OHR.D_UHD.jpg", "2023-06-01"),
  entry("OHR.E_UHD.jpg", "2022-02-02")
];

test("parseIndexMarkdown：解析有效行，按日期降序，去重并过滤非 4K", () => {
  const entries = parseIndexMarkdown(MARKDOWN);
  assert.deepEqual(entries.map((item) => item.date), ["2025-03-05", "2025-03-03", "2024-12-31"]);
  assert.deepEqual(entries[0], {
    id: "OHR.SnowMountain_ZH-CN456_UHD.jpg",
    date: "2025-03-05",
    title: "晨雾中的雪山 & 湖泊",
    year: "2025",
    month: "03"
  });
});

test("parseIndexMarkdown：空内容、无关内容返回空数组", () => {
  assert.deepEqual(parseIndexMarkdown(""), []);
  assert.deepEqual(parseIndexMarkdown(null), []);
  assert.deepEqual(parseIndexMarkdown("<html><body>404 Not Found</body></html>"), []);
});

test("parseIndexMarkdown：标题为空时用日期；id 里的转义会被还原", () => {
  const [item] = parseIndexMarkdown(line("2025-01-01", "", "OHR.New%2EYear_UHD.jpg"));
  assert.equal(item.title, "2025-01-01");
  assert.equal(item.id, "OHR.New.Year_UHD.jpg");
});

test("sanitizeIndexEntries：过滤脏数据并重新推导年月", () => {
  const result = sanitizeIndexEntries([
    { id: "OHR.A_UHD.jpg", date: "2024-05-06", title: "标题", year: "错的", month: "错的" },
    { id: "OHR.A_UHD.jpg", date: "2024-05-07", title: "重复 id" },
    { id: "bad id", date: "2024-05-08" },
    { id: "OHR.B_UHD.jpg", date: "不是日期" },
    { id: "OHR.C_UHD.jpg", date: "2025-01-01" },
    null
  ]);
  assert.deepEqual(result, [
    { id: "OHR.C_UHD.jpg", date: "2025-01-01", title: "2025-01-01", year: "2025", month: "01" },
    { id: "OHR.A_UHD.jpg", date: "2024-05-06", title: "标题", year: "2024", month: "05" }
  ]);
  assert.deepEqual(sanitizeIndexEntries(undefined), []);
});

test("sanitizeRecord：有效记录由文件名推导日期", () => {
  assert.deepEqual(sanitizeRecord({ id: "OHR.A_UHD.jpg", file: "bing-2025-03-05.jpg", title: "雪山", savedAt: "100", date: "错的" }), {
    id: "OHR.A_UHD.jpg",
    date: "2025-03-05",
    title: "雪山",
    file: "bing-2025-03-05.jpg",
    savedAt: 100
  });
});

test("sanitizeRecord：文件名不合法时视为未设置壁纸", () => {
  assert.equal(sanitizeRecord(null), null);
  assert.equal(sanitizeRecord({}), null);
  assert.equal(sanitizeRecord({ file: "../../etc/passwd" }), null);
  assert.equal(sanitizeRecord({ file: "bing-2025-03-05.png" }), null);
});

test("sanitizeRandom：默认值与类型纠正", () => {
  assert.deepEqual(sanitizeRandom(null), DEFAULT_RANDOM);
  assert.deepEqual(sanitizeRandom({ enabled: 1, startYear: "abc", endYear: 2024, lastChangedAt: "5" }), {
    enabled: true,
    startYear: "",
    endYear: "",
    lastChangedAt: 5
  });
});

test("sanitizeRandom：起止年份颠倒时自动交换", () => {
  const result = sanitizeRandom({ startYear: "2025", endYear: "2022" });
  assert.equal(result.startYear, "2022");
  assert.equal(result.endYear, "2025");
});

test("filterByYears：含边界；空串表示不限", () => {
  const ids = (start, end) => filterByYears(ENTRIES, start, end).map((item) => item.year);
  assert.deepEqual(ids("", ""), ["2025", "2025", "2024", "2023", "2022"]);
  assert.deepEqual(ids("2024", ""), ["2025", "2025", "2024"]);
  assert.deepEqual(ids("", "2023"), ["2023", "2022"]);
  assert.deepEqual(ids("2023", "2024"), ["2024", "2023"]);
  assert.deepEqual(ids("2030", ""), []);
});

test("pickRandom：避开当前壁纸", () => {
  const two = ENTRIES.slice(0, 2);
  for (const random of [() => 0, () => 0.5, () => 0.999]) {
    assert.equal(pickRandom(two, two[0].id, random), two[1]);
  }
});

test("pickRandom：只有一张候选时允许重复；没有候选返回 null", () => {
  const one = ENTRIES.slice(0, 1);
  assert.equal(pickRandom(one, one[0].id), one[0]);
  assert.equal(pickRandom([], "x"), null);
});

test("pickRandom：随机数决定取哪一张", () => {
  assert.equal(pickRandom(ENTRIES, "", () => 0), ENTRIES[0]);
  assert.equal(pickRandom(ENTRIES, "", () => 0.999), ENTRIES.at(-1));
});

test("imageUrls / fileNameFor", () => {
  const item = entry("OHR.Snow Mountain_UHD.jpg", "2025-03-05");
  const urls = imageUrls(item);
  assert.match(urls.thumb, /^https:\/\/cn\.bing\.com\/th\?id=OHR\.Snow%20Mountain_UHD\.jpg&.*w=384&h=216/);
  assert.match(urls.image, /w=3840&h=2160/);
  assert.equal(fileNameFor(item), "bing-2025-03-05.jpg");
});

test("isRotationDue：未开启时永远不到期", () => {
  assert.equal(isRotationDue({ enabled: false, lastChangedAt: 0 }, 1e12), false);
});

test("isRotationDue：从未更换过或已满 24 小时才到期", () => {
  const now = 1_700_000_000_000;
  assert.equal(isRotationDue({ enabled: true, lastChangedAt: 0 }, now), true);
  assert.equal(isRotationDue({ enabled: true, lastChangedAt: now - ROTATION_INTERVAL_MS + 1 }, now), false);
  assert.equal(isRotationDue({ enabled: true, lastChangedAt: now - ROTATION_INTERVAL_MS }, now), true);
});

test("yearsOf / monthsOf：去重并降序", () => {
  assert.deepEqual(yearsOf(ENTRIES), ["2025", "2024", "2023", "2022"]);
  assert.deepEqual(monthsOf(ENTRIES, "2025"), ["03", "01"]);
  assert.deepEqual(monthsOf(ENTRIES, "1999"), []);
});

test("describeRange", () => {
  assert.equal(describeRange({ startYear: "", endYear: "" }), "全部年份");
  assert.equal(describeRange({ startYear: "2023", endYear: "2024" }), "2023—2024 年");
  assert.equal(describeRange({ startYear: "2024", endYear: "2024" }), "2024 年");
  assert.equal(describeRange({ startYear: "2023", endYear: "" }), "2023 年及以后");
  assert.equal(describeRange({ startYear: "", endYear: "2024" }), "2024 年及以前");
});

test("formatDateTime：本地时间的 MM-DD HH:mm", () => {
  assert.equal(formatDateTime(new Date(2025, 2, 5, 8, 7).getTime()), "03-05 08:07");
});
