import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hostnameOf,
  isLocalHostname,
  isValidHttpUrl,
  looksLikeUrl,
  normalizeUrl,
  originOf,
  toHttpUrl
} from "../../src/lib/url.js";

test("isLocalHostname：识别 localhost 与内网网段", () => {
  for (const host of ["localhost", "app.localhost", "nas.local", "127.0.0.1", "10.1.2.3", "192.168.1.1", "172.16.0.1", "172.31.255.255"]) {
    assert.equal(isLocalHostname(host), true, host);
  }
  for (const host of ["", "example.com", "8.8.8.8", "172.15.0.1", "172.32.0.1", "192.169.1.1"]) {
    assert.equal(isLocalHostname(host), false, host);
  }
});

test("normalizeUrl：补全协议头，本地地址用 http", () => {
  assert.equal(normalizeUrl("github.com"), "https://github.com");
  assert.equal(normalizeUrl("  github.com/a?b=1  "), "https://github.com/a?b=1");
  assert.equal(normalizeUrl("//github.com"), "https://github.com");
  assert.equal(normalizeUrl("localhost:3000"), "http://localhost:3000");
  assert.equal(normalizeUrl("192.168.1.1/admin"), "http://192.168.1.1/admin");
  assert.equal(normalizeUrl("user@10.0.0.2:8080"), "http://user@10.0.0.2:8080");
});

test("normalizeUrl：已有协议头时原样返回；空输入返回空串", () => {
  assert.equal(normalizeUrl("http://example.com"), "http://example.com");
  assert.equal(normalizeUrl("HTTPS://Example.com"), "HTTPS://Example.com");
  assert.equal(normalizeUrl(""), "");
  assert.equal(normalizeUrl(null), "");
  assert.equal(normalizeUrl(undefined), "");
});

test("isValidHttpUrl：只接受完整的 http(s) 地址", () => {
  assert.equal(isValidHttpUrl("https://example.com"), true);
  assert.equal(isValidHttpUrl("http://localhost:3000/x"), true);
  assert.equal(isValidHttpUrl("https://"), false);
  assert.equal(isValidHttpUrl("ftp://example.com"), false);
  assert.equal(isValidHttpUrl("javascript:alert(1)"), false);
  assert.equal(isValidHttpUrl(""), false);
  assert.equal(isValidHttpUrl(null), false);
});

test("toHttpUrl：规范化并校验，无效返回空串", () => {
  assert.equal(toHttpUrl("example.com"), "https://example.com");
  assert.equal(toHttpUrl("https://"), "");
  assert.equal(toHttpUrl(""), "");
  assert.equal(toHttpUrl("a b"), "");
});

test("originOf / hostnameOf", () => {
  assert.equal(originOf("github.com/a/b?c"), "https://github.com");
  assert.equal(originOf("http://localhost:3000/x"), "http://localhost:3000");
  assert.equal(originOf(""), "");
  assert.equal(hostnameOf("https://www.zhihu.com/hot"), "www.zhihu.com");
  assert.equal(hostnameOf("https://"), "https://");
});

test("looksLikeUrl：区分网址与搜索关键词", () => {
  for (const text of ["https://a.b", "http://x", "example.com", "example.com:8080/docs", "sub.example.co.uk/path?q=1", "localhost", "localhost:5173/app", "192.168.1.1", "10.0.0.1:8080"]) {
    assert.equal(looksLikeUrl(text), true, text);
  }
  for (const text of ["hello world", "what is example.com", "node.js 教程", "C++", "example", "中文.关键词", ""]) {
    assert.equal(looksLikeUrl(text), false, text);
  }
});
