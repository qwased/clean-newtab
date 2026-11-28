/**
 * 预览：用真实网络打开加载了本扩展的浏览器，方便人工检查界面（真实的站点图标、真实的壁纸）。
 *
 *   node tests/e2e/preview.mjs           打开有界面的浏览器并停留，关闭浏览器窗口即结束
 *   node tests/e2e/preview.mjs --dark    以系统深色模式打开
 *   node tests/e2e/preview.mjs --shots   不停留：等图标加载后截取首页的浅色 / 深色截图就退出
 *
 * 使用临时的浏览器配置，不影响日常使用的浏览器；每次都是全新的默认数据。
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { ROOT, launchExtension } from "./launch.mjs";

const args = new Set(process.argv.slice(2));
const shotsOnly = args.has("--shots");

const browser = await launchExtension({
  headless: shotsOnly,
  colorScheme: args.has("--dark") ? "dark" : "light"
});
const page = browser.context.pages()[0] ?? await browser.context.newPage();
await page.goto(browser.newtabUrl);
await page.waitForSelector("html[data-ready]");
console.log(`扩展页面：${browser.newtabUrl}`);

if (shotsOnly) {
  const dir = path.join(ROOT, "tests/e2e/screenshots");
  mkdirSync(dir, { recursive: true });
  // 等站点图标取回来（取不到的会在超时后显示首字徽章）
  await page.waitForTimeout(9000);
  await page.screenshot({ path: path.join(dir, "preview-light.png") });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(dir, "preview-dark.png") });
  await browser.close();
  console.log(`截图已保存到 ${path.relative(process.cwd(), dir)}`);
} else {
  console.log("浏览器已打开，关闭浏览器窗口即可结束。");
  await new Promise((resolve) => browser.context.on("close", resolve));
  await browser.close();
}
