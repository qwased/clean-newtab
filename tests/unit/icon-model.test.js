import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ICON_LIMITS,
  faviconCandidates,
  isUsableIconDataUrl,
  mergeIconCache,
  sanitizeIconCache,
  sniffImageMime,
  trimIconCache
} from "../../src/features/site-icons/icon-model.js";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const ok = (fetchedAt, dataUrl = PNG) => ({ status: "ok", dataUrl, sourceUrl: "", fetchedAt });
const failed = (fetchedAt) => ({ status: "failed", fetchedAt });
const bytes = (...values) => new Uint8Array(values);
const textBytes = (text) => new TextEncoder().encode(text);

test("faviconCandidates：只向站点自身请求图标", () => {
  assert.deepEqual(faviconCandidates("github.com/user/repo"), [
    "https://github.com/favicon.ico",
    "https://github.com/favicon.png",
    "https://github.com/apple-touch-icon.png"
  ]);
  assert.deepEqual(faviconCandidates(""), []);
});

test("isUsableIconDataUrl：只接受不超长的 base64 图片", () => {
  assert.equal(isUsableIconDataUrl(PNG), true);
  assert.equal(isUsableIconDataUrl("data:image/svg+xml;base64,PHN2Zz4="), true);
  assert.equal(isUsableIconDataUrl("data:text/html;base64,PGI+"), false);
  assert.equal(isUsableIconDataUrl("https://a.com/favicon.ico"), false);
  assert.equal(isUsableIconDataUrl(`data:image/png;base64,${"A".repeat(ICON_LIMITS.maxDataUrlChars)}`), false);
  assert.equal(isUsableIconDataUrl(null), false);
});

test("sanitizeIconCache：保留有效条目，丢弃损坏的", () => {
  const result = sanitizeIconCache({
    "https://good.com": { status: "ok", dataUrl: PNG, sourceUrl: "https://good.com/favicon.ico", fetchedAt: 5, junk: 1 },
    "https://failed.com": { status: "failed", fetchedAt: "8" },
    "https://bad-data.com": { status: "ok", dataUrl: "javascript:alert(1)" },
    "https://unknown-status.com": { status: "loading" },
    "not-an-origin": ok(1),
    "https://null.com": null
  });
  assert.deepEqual(result, {
    "https://good.com": { status: "ok", dataUrl: PNG, sourceUrl: "https://good.com/favicon.ico", fetchedAt: 5 },
    "https://failed.com": { status: "failed", fetchedAt: 8 }
  });
});

test("sanitizeIconCache：非对象输入返回空缓存；条数有上限", () => {
  assert.deepEqual(sanitizeIconCache(null), {});
  assert.deepEqual(sanitizeIconCache([ok(1)]), {});
  assert.deepEqual(sanitizeIconCache("text"), {});

  const huge = {};
  for (let i = 0; i < ICON_LIMITS.maxEntries + 30; i += 1) huge[`https://site${i}.com`] = failed(i);
  assert.equal(Object.keys(sanitizeIconCache(huge)).length, ICON_LIMITS.maxEntries);
});

test("mergeIconCache：只接收本地没有的或更新的条目", () => {
  const current = { "https://a.com": ok(10), "https://b.com": failed(10) };
  const merged = mergeIconCache(current, {
    "https://a.com": failed(5),
    "https://b.com": ok(20),
    "https://c.com": ok(1)
  });
  assert.deepEqual(merged, { "https://a.com": ok(10), "https://b.com": ok(20), "https://c.com": ok(1) });
});

test("mergeIconCache：没有变化时返回原对象；有变化时不修改原对象", () => {
  const current = { "https://a.com": ok(10) };
  assert.equal(mergeIconCache(current, { "https://a.com": ok(10) }), current);
  assert.equal(mergeIconCache(current, {}), current);

  const merged = mergeIconCache(current, { "https://b.com": ok(1) });
  assert.notEqual(merged, current);
  assert.deepEqual(Object.keys(current), ["https://a.com"]);
});

test("trimIconCache：没超限时原样保留", () => {
  const cache = { "https://a.com": ok(1), "https://b.com": failed(2) };
  assert.deepEqual(trimIconCache(cache), cache);
});

test("trimIconCache：超过条数上限时淘汰最早的", () => {
  const cache = {};
  for (let i = 0; i < ICON_LIMITS.maxEntries + 5; i += 1) cache[`https://site${i}.com`] = failed(i);
  const trimmed = trimIconCache(cache);
  assert.equal(Object.keys(trimmed).length, ICON_LIMITS.maxEntries);
  assert.equal("https://site0.com" in trimmed, false);
  assert.equal("https://site4.com" in trimmed, false);
  assert.equal("https://site5.com" in trimmed, true);
});

test("trimIconCache：超过总大小上限时淘汰最早的", () => {
  const big = `data:image/png;base64,${"A".repeat(ICON_LIMITS.maxDataUrlChars - 100)}`;
  const cache = {};
  const count = Math.ceil(ICON_LIMITS.maxTotalChars / big.length) + 2;
  for (let i = 0; i < count; i += 1) cache[`https://site${i}.com`] = ok(i, big);
  const trimmed = trimIconCache(cache);
  const total = Object.values(trimmed).reduce((sum, entry) => sum + entry.dataUrl.length, 0);
  assert.ok(total <= ICON_LIMITS.maxTotalChars);
  assert.equal("https://site0.com" in trimmed, false);
  assert.equal(`https://site${count - 1}.com` in trimmed, true);
});

test("sniffImageMime：按文件头识别常见图片格式", () => {
  assert.equal(sniffImageMime(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a)), "image/png");
  assert.equal(sniffImageMime(bytes(0xff, 0xd8, 0xff, 0xe0)), "image/jpeg");
  assert.equal(sniffImageMime(bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61)), "image/gif");
  assert.equal(sniffImageMime(bytes(0x42, 0x4d, 0x00, 0x00)), "image/bmp");
  assert.equal(sniffImageMime(bytes(0x00, 0x00, 0x01, 0x00, 0x01, 0x00)), "image/x-icon");
  assert.equal(sniffImageMime(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50)), "image/webp");
  assert.equal(sniffImageMime(textBytes('  <svg xmlns="http://www.w3.org/2000/svg"></svg>')), "image/svg+xml");
  assert.equal(sniffImageMime(textBytes('<?xml version="1.0"?><svg></svg>')), "image/svg+xml");
});

test("sniffImageMime：不是图片时返回空串", () => {
  assert.equal(sniffImageMime(textBytes("<!DOCTYPE html><html><body>404</body></html>")), "");
  assert.equal(sniffImageMime(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45)), "");
  assert.equal(sniffImageMime(bytes(1, 2)), "");
  assert.equal(sniffImageMime(null), "");
});
