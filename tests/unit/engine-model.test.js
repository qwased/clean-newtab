import assert from "node:assert/strict";
import { test } from "node:test";
import { BUILTIN_ENGINE_IDS } from "../../src/features/search/builtin-engines.js";
import {
  ENGINE_NAME_MAX,
  buildEngineList,
  buildSearchUrl,
  createCustomEngineId,
  moveInOrder,
  normalizeEngineName,
  normalizeSearchUrl,
  pickEngineId,
  sanitizeCustomEngines,
  sanitizeEnginePrefs,
  validateNewEngine
} from "../../src/features/search/engine-model.js";

const zhihu = { id: "custom:zhihu", name: "知乎", searchUrl: "https://www.zhihu.com/search?q=" };

test("内置引擎的 id 互不重复", () => {
  assert.equal(new Set(BUILTIN_ENGINE_IDS).size, BUILTIN_ENGINE_IDS.length);
  assert.ok(BUILTIN_ENGINE_IDS.includes("bing"));
});

test("normalizeEngineName：折叠空白并按字符截断", () => {
  assert.equal(normalizeEngineName("  知  乎\n"), "知 乎");
  assert.equal(Array.from(normalizeEngineName("字".repeat(40))).length, ENGINE_NAME_MAX);
  assert.equal(normalizeEngineName(null), "");
});

test("normalizeSearchUrl：接受正常地址并保留占位符", () => {
  assert.equal(normalizeSearchUrl("https://a.com/s?q="), "https://a.com/s?q=");
  assert.equal(normalizeSearchUrl("a.com/s?q=%s"), "https://a.com/s?q=%s");
  assert.equal(normalizeSearchUrl("https://a.com/{query}/x"), "https://a.com/{query}/x");
  assert.equal(normalizeSearchUrl("localhost:8080/search?q="), "http://localhost:8080/search?q=");
});

test("normalizeSearchUrl：拒绝空白、非 http、不像域名的输入", () => {
  for (const input of ["", "   ", "https://a .com/?q=", "ftp://a.com", "https://随便写", "https://", "justword"]) {
    assert.equal(normalizeSearchUrl(input), "", JSON.stringify(input));
  }
});

test("buildSearchUrl：追加到末尾或替换占位符，关键词会被编码", () => {
  assert.equal(buildSearchUrl("https://a.com/s?q=", "你好 world"), "https://a.com/s?q=%E4%BD%A0%E5%A5%BD%20world");
  assert.equal(buildSearchUrl("https://a.com/s?q=%s&x=1", "a&b"), "https://a.com/s?q=a%26b&x=1");
  assert.equal(buildSearchUrl("https://a.com/{query}/list", "c#"), "https://a.com/c%23/list");
});

test("createCustomEngineId：带前缀且避开已占用的 id", () => {
  const first = createCustomEngineId([]);
  const second = createCustomEngineId([first]);
  assert.ok(first.startsWith("custom:"));
  assert.notEqual(first, second);
});

test("sanitizeCustomEngines：过滤无效条目与重名", () => {
  const result = sanitizeCustomEngines([
    zhihu,
    null,
    "字符串",
    { id: "x", name: "", searchUrl: "https://a.com/?q=" },
    { id: "y", name: "坏地址", searchUrl: "not a url" },
    { id: "z", name: "知乎", searchUrl: "https://other.com/?q=" }
  ]);
  assert.deepEqual(result, [zhihu]);
  assert.deepEqual(sanitizeCustomEngines("不是数组"), []);
});

test("sanitizeCustomEngines：修复缺失、重复、与内置冲突的 id", () => {
  const result = sanitizeCustomEngines([
    { id: "bing", name: "山寨必应", searchUrl: "https://a.com/?q=" },
    { id: "dup", name: "一号", searchUrl: "https://b.com/?q=" },
    { id: "dup", name: "二号", searchUrl: "https://c.com/?q=" },
    { name: "三号", searchUrl: "https://d.com/?q=" }
  ]);
  const ids = result.map((engine) => engine.id);
  assert.equal(result.length, 4);
  assert.equal(new Set(ids).size, 4);
  assert.ok(!ids.includes("bing"));
  assert.equal(ids[1], "dup");
});

test("sanitizeEnginePrefs：首次使用时内置在前、自定义在后", () => {
  const prefs = sanitizeEnginePrefs(null, [zhihu]);
  assert.deepEqual(prefs.order, [...BUILTIN_ENGINE_IDS, zhihu.id]);
  assert.deepEqual(prefs.removed, []);
});

test("sanitizeEnginePrefs：保留用户顺序，丢弃不存在的 id，新引擎补到末尾", () => {
  const prefs = sanitizeEnginePrefs({ order: ["google", "ghost", "bing", "google"], removed: ["baidu", "ghost", "baidu"] }, [zhihu]);
  assert.deepEqual(prefs.removed, ["baidu"]);
  assert.deepEqual(prefs.order.slice(0, 2), ["google", "bing"]);
  assert.ok(!prefs.order.includes("baidu"));
  assert.ok(!prefs.order.includes("ghost"));
  assert.equal(prefs.order.at(-1), zhihu.id);
  assert.equal(new Set(prefs.order).size, prefs.order.length);
});

test("sanitizeEnginePrefs：一个引擎都不剩时恢复全部内置", () => {
  const prefs = sanitizeEnginePrefs({ order: [], removed: [...BUILTIN_ENGINE_IDS] }, []);
  assert.deepEqual(prefs.removed, []);
  assert.deepEqual(prefs.order, BUILTIN_ENGINE_IDS);
});

test("sanitizeEnginePrefs：内置全删但还有自定义引擎时是合法状态", () => {
  const prefs = sanitizeEnginePrefs({ order: [], removed: [...BUILTIN_ENGINE_IDS] }, [zhihu]);
  assert.deepEqual(prefs.order, [zhihu.id]);
  assert.equal(prefs.removed.length, BUILTIN_ENGINE_IDS.length);
});

test("buildEngineList：按偏好顺序输出，并区分内置与自定义", () => {
  const prefs = sanitizeEnginePrefs({ order: [zhihu.id, "github"], removed: BUILTIN_ENGINE_IDS.filter((id) => id !== "github") }, [zhihu]);
  const list = buildEngineList([zhihu], prefs);
  assert.deepEqual(list.map((engine) => engine.id), [zhihu.id, "github"]);
  assert.equal(list[0].custom, true);
  assert.equal(list[0].icon, null);
  assert.equal(list[1].custom, false);
  assert.match(list[1].icon, /^<svg/);
});

test("validateNewEngine：通过时返回整理后的名称与地址", () => {
  assert.deepEqual(validateNewEngine({ name: "  豆  瓣 ", url: "douban.com/search?q=" }, []), {
    ok: true,
    value: { name: "豆 瓣", searchUrl: "https://douban.com/search?q=" }
  });
});

test("validateNewEngine：各类错误都有明确的原因", () => {
  const errorOf = (input, customs = []) => validateNewEngine(input, customs).error;
  assert.match(errorOf({ name: "", url: "a.com" }), /名称/);
  assert.match(errorOf({ name: "字".repeat(ENGINE_NAME_MAX + 1), url: "a.com" }), /最多/);
  assert.match(errorOf({ name: "知乎", url: "a.com" }, [zhihu]), /同名/);
  assert.match(errorOf({ name: "新引擎", url: "" }), /搜索地址/);
  assert.match(errorOf({ name: "新引擎", url: "乱写" }), /有效网址/);
});

test("moveInOrder：上移、下移；到头或找不到时返回 null", () => {
  const order = ["a", "b", "c"];
  assert.deepEqual(moveInOrder(order, "b", "up"), ["b", "a", "c"]);
  assert.deepEqual(moveInOrder(order, "b", "down"), ["a", "c", "b"]);
  assert.equal(moveInOrder(order, "a", "up"), null);
  assert.equal(moveInOrder(order, "c", "down"), null);
  assert.equal(moveInOrder(order, "zzz", "up"), null);
  assert.deepEqual(order, ["a", "b", "c"], "不修改原数组");
});

test("pickEngineId：会话选择 > 默认引擎 > 最后一次使用 > 第一个", () => {
  const ids = ["bing", "google", "baidu"];
  assert.equal(pickEngineId(ids, { sessionId: "baidu", defaultId: "google", lastId: "bing" }), "baidu");
  assert.equal(pickEngineId(ids, { defaultId: "google", lastId: "baidu" }), "google");
  assert.equal(pickEngineId(ids, { lastId: "baidu" }), "baidu");
  assert.equal(pickEngineId(ids), "bing");
});

test("pickEngineId：指向已不存在的引擎时跳过", () => {
  const ids = ["bing", "google"];
  assert.equal(pickEngineId(ids, { sessionId: "gone", defaultId: "google" }), "google");
  assert.equal(pickEngineId(ids, { sessionId: 123, defaultId: null, lastId: "gone" }), "bing");
  assert.equal(pickEngineId([], { defaultId: "bing" }), "");
});
