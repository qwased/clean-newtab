import assert from "node:assert/strict";
import { test } from "node:test";
import { clampText, formatBytes, hashText, initialOf, pad2 } from "../../src/lib/text.js";

test("clampText：不超长时原样返回", () => {
  assert.equal(clampText("hello", 10), "hello");
  assert.equal(clampText("hello", 5), "hello");
  assert.equal(clampText(null, 5), "");
});

test("clampText：超长时截断并加省略号，总长度不超过上限", () => {
  assert.equal(clampText("abcdefghij", 5), "abcd…");
  assert.equal(Array.from(clampText("一二三四五六七八九十", 6)).length, 6);
});

test("clampText：按字符而不是码元截断，不会把 emoji 截成半个", () => {
  const result = clampText("😀😀😀😀😀", 3);
  assert.equal(result, "😀😀…");
  assert.equal(result.isWellFormed(), true);
});

test("clampText：collapseWhitespace 折叠空白；上限为 0 表示不限", () => {
  assert.equal(clampText("  a \n\t b  ", 10, { collapseWhitespace: true }), "a b");
  assert.equal(clampText("abc", 0), "abc");
});

test("hashText：稳定、非负", () => {
  assert.equal(hashText("GitHub"), hashText("GitHub"));
  assert.notEqual(hashText("GitHub"), hashText("GitLab"));
  for (const text of ["", "a", "哔哩哔哩", "x".repeat(500)]) {
    assert.ok(hashText(text) >= 0, text);
  }
});

test("initialOf：取首字符并大写", () => {
  assert.equal(initialOf("github"), "G");
  assert.equal(initialOf("  知乎"), "知");
  assert.equal(initialOf("😀 表情"), "😀");
  assert.equal(initialOf(""), "·");
  assert.equal(initialOf("", "S"), "S");
});

test("formatBytes / pad2", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1023), "1023 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(5 * 1024 * 1024), "5.0 MB");
  assert.equal(formatBytes(3 * 1024 ** 3), "3.00 GB");
  assert.equal(pad2(7), "07");
  assert.equal(pad2(12), "12");
});
