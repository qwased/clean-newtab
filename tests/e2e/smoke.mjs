/**
 * 端到端冒烟测试：在真实的 Chromium 里加载扩展，把主要功能走一遍。
 *
 *   node tests/e2e/smoke.mjs            无头运行
 *   E2E_HEADED=1 node tests/e2e/smoke.mjs   有界面运行，方便观察
 *
 * 网络请求全部由 network-stub.mjs 在本地应答，不依赖外网。
 * 过程中的截图保存在 tests/e2e/screenshots/。
 * 各步骤共用同一个页面并按顺序执行，后面的步骤依赖前面留下的状态。
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, launchExtension } from "./launch.mjs";
import { WALLPAPER_COUNT_2025_03, installNetworkStub } from "./network-stub.mjs";

const SHOTS = path.join(ROOT, "tests/e2e/screenshots");
const TMP = mkdtempSync(path.join(os.tmpdir(), "clean-newtab-files-"));
mkdirSync(SHOTS, { recursive: true });

const browser = await launchExtension({ headless: !process.env.E2E_HEADED });
const { context, newtabUrl } = browser;
context.setDefaultTimeout(8000);
const network = await installNetworkStub(context);

const page = context.pages()[0] ?? await context.newPage();
const problems = [];
watchForProblems(page, "页面 1");

// ---------- 小工具 ----------

function watchForProblems(target, label) {
  target.on("pageerror", (err) => problems.push(`[${label}] 未捕获异常：${err.message}`));
  target.on("console", (message) => {
    if (message.type() !== "error") return;
    // 假网络对图标请求返回 404，浏览器会为此打印一条错误，属于预期
    if (/Failed to load resource/.test(message.text())) return;
    problems.push(`[${label}] console.error：${message.text()}`);
  });
}

const results = [];
async function step(name, run) {
  const started = Date.now();
  try {
    await run();
    results.push({ name, ok: true });
    console.log(`  ✔ ${name} (${Date.now() - started}ms)`);
  } catch (err) {
    results.push({ name, ok: false });
    console.log(`  ✘ ${name}\n      ${String(err?.message ?? err).split("\n").join("\n      ")}`);
    await shot(`fail-${results.length}`).catch(() => {});
    // 尽量收拾现场，让后面的步骤还有机会跑
    await page.keyboard.press("Escape").catch(() => {});
  }
}

/** 轮询直到条件成立；超时则以 label 为信息抛错 */
async function until(check, label, timeout = 6000) {
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (err) {
      lastError = err;
    }
    await page.waitForTimeout(50);
  }
  throw new Error(`等待超时：${label}${lastError ? `（${lastError.message}）` : ""}`);
}

/**
 * 等页面上正在播放的过渡与动画播完（无限循环的转圈除外）。
 * 截图前必须等：否则拍到的是淡入到一半的弹窗、变色到一半的按钮，没法用来判断视觉效果。
 */
const settle = (target = page) => target.evaluate(() => Promise.race([
  Promise.allSettled(
    document.getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
      .map((animation) => animation.finished)
  ),
  new Promise((resolve) => setTimeout(resolve, 2000))
]));

async function shot(name) {
  await settle();
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

async function openNewtab(target = page) {
  await target.goto(newtabUrl);
  await target.waitForSelector("html[data-ready]");
}

const cards = (target = page) => target.locator("#shortcuts .shortcut[data-id]");
const cardIds = (target = page) => cards(target).evaluateAll((els) => els.map((el) => el.dataset.id));
const cardNames = (target = page) => target.locator("#shortcuts .shortcut[data-id] .shortcut__name").allTextContents();
const toolbar = (ref) => page.locator(`#toolbar [data-ref="${ref}"]`);
const searchInput = () => page.locator('#search [data-ref="input"]');
const placeholder = () => searchInput().getAttribute("placeholder");
const openDialog = () => page.locator("dialog[open]").last();
const dialogCount = () => page.locator("dialog[open]").count();
const rootAttr = (name, target = page) => target.evaluate((attr) => document.documentElement.getAttribute(attr), name);

/** 当前显示着的提示条文字；没有显示时为 null */
const toastText = (target = page) => target.evaluate(() => {
  const toast = document.querySelector(".toast");
  return toast?.matches(":popover-open") ? toast.querySelector(".toast__message").textContent : null;
});

async function expectToast(pattern, target = page) {
  await until(async () => pattern.test((await toastText(target)) ?? ""), `提示条内容匹配 ${pattern}`);
}

async function clickToastAction() {
  await page.locator(".toast__action").click();
}

async function closeDialog() {
  await openDialog().locator('[data-ref="dialogClose"]').click();
  await until(async () => (await dialogCount()) === 0, "弹窗关闭");
}

/** 拖动滑杆到指定值（Playwright 的 fill() 不支持 range 输入框）：input 对应拖动中，change 对应松手 */
async function setRange(locator, value) {
  await locator.evaluate((el, next) => {
    el.value = String(next);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

async function selectEngine(name) {
  await page.locator('#search [data-ref="engineBtn"]').click();
  await page.locator('#search [data-ref="engineList"] .menu__item', { hasText: name }).click();
}

async function openEngineManager() {
  await page.locator('#search [data-ref="engineBtn"]').click();
  await page.locator('#search [data-ref="manageBtn"]').click();
  await openDialog().waitFor();
}

/** 快捷方式图标底的中心点坐标 */
async function tileCenter(index) {
  const box = await cards().nth(index).locator(".shortcut__tile").boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

// ---------- 测试步骤 ----------

console.log(`\n扩展页面：${newtabUrl}\n`);

await step("首屏：时钟、默认引擎、6 个默认快捷方式", async () => {
  await openNewtab();
  assert.match(await page.locator('#clock [data-ref="time"]').textContent(), /^\d{2}:\d{2}$/);
  assert.match(await page.locator('#clock [data-ref="date"]').textContent(), /^\d{1,2}月\d{1,2}日 星期[日一二三四五六]$/);
  assert.match(await placeholder(), /必应/);
  assert.equal(await cards().count(), 6);
  assert.equal(await page.locator("#shortcuts .shortcut--add").count(), 1);
  assert.equal(await page.locator("svg.icon").count() > 5, true, "图标占位符已被替换成 SVG");
  assert.equal(await page.locator("i[data-icon]").count(), 0, "不应残留未替换的图标占位符");
  await shot("01-home-light");
});

await step("取不到图标的站点显示首字徽章，且只请求一次", async () => {
  const cachedOrigins = () => page.evaluate(async () => Object.keys((await chrome.storage.local.get("iconCache")).iconCache ?? {}).length);
  const faviconRequests = () => network.requests.filter((url) => url.includes("github.com/favicon")).length;

  await until(async () => (await cachedOrigins()) === 6, "6 个默认站点的图标结果（都是失败）已写入缓存");
  assert.equal(await page.locator("#shortcuts .letter-badge").count(), 6);
  const before = faviconRequests();
  assert.equal(before >= 1, true, "首次显示时应向站点请求过图标");

  await openNewtab();
  await page.waitForTimeout(500);
  assert.equal(faviconRequests(), before, "失败结果已缓存，刷新页面不应重新请求");
});

await step("搜索引擎：切换、刷新后保持", async () => {
  await selectEngine("谷歌");
  assert.match(await placeholder(), /谷歌/);
  assert.equal(await page.locator('#search [data-ref="menu"]').isHidden(), true);
  await openNewtab();
  assert.match(await placeholder(), /谷歌/, "本次会话内保持手动选择的引擎");
});

await step("搜索：关键词交给搜索引擎，网址直达", async () => {
  await searchInput().fill("hello world");
  await searchInput().press("Enter");
  await page.waitForURL("https://www.google.com/search?q=hello%20world");
  await openNewtab();
  await searchInput().fill("example.com:8080/docs");
  await searchInput().press("Enter");
  await page.waitForURL("https://example.com:8080/docs");
  await openNewtab();
});

await step("搜索框：清空按钮", async () => {
  const clearBtn = page.locator('#search [data-ref="clearBtn"]');
  assert.equal(await clearBtn.isHidden(), true);
  await searchInput().fill("abc");
  assert.equal(await clearBtn.isVisible(), true);
  await clearBtn.click();
  assert.equal(await searchInput().inputValue(), "");
  assert.equal(await clearBtn.isHidden(), true);
});

await step("添加快捷方式：自动填入网页标题，保存后获取并缓存图标", async () => {
  await page.locator("#shortcuts .shortcut--add").click();
  const dialog = openDialog();
  assert.equal(await dialog.locator(".dialog__title").textContent(), "添加快捷方式");
  await dialog.locator("#shortcut-url").fill("icon.test/path");
  await dialog.locator("#shortcut-url").press("Tab");
  await until(async () => (await dialog.locator("#shortcut-name").inputValue()) === "icon.test 的标题", "名称被自动填为网页标题");
  await shot("02-dialog-add-shortcut");
  await dialog.locator('button[type="submit"]').click();
  await expectToast(/已添加「icon\.test 的标题」/);
  assert.equal(await dialogCount(), 0);
  assert.equal(await cards().count(), 7);
  await until(async () => (await cards().last().locator("img.site-icon").count()) === 1, "新卡片显示取到的站点图标");
  assert.equal(await cards().last().locator(".shortcut__link").getAttribute("href"), "https://icon.test/path");
});

await step("添加快捷方式：无效网址在表单内报错", async () => {
  await page.locator("#shortcuts .shortcut--add").click();
  const dialog = openDialog();
  await dialog.locator("#shortcut-url").fill("https://");
  await dialog.locator('button[type="submit"]').click();
  await until(async () => /格式不正确/.test(await dialog.locator(".form-error").textContent()), "显示网址格式错误");
  assert.equal(await dialogCount(), 1, "出错时弹窗保持打开");
  await page.keyboard.press("Escape");
  await until(async () => (await dialogCount()) === 0, "Esc 关闭弹窗");
  assert.equal(await cards().count(), 7);
});

await step("编辑快捷方式：悬停出现编辑徽标，修改后可撤销", async () => {
  const card = cards().last();
  await card.hover();
  await card.locator(".shortcut__badge--edit").click();
  const dialog = openDialog();
  assert.equal(await dialog.locator(".dialog__title").textContent(), "编辑快捷方式");
  assert.equal(await dialog.locator('[data-ref="deleteBtn"]').isVisible(), true);
  await dialog.locator("#shortcut-name").fill("改过的名字");
  await dialog.locator('button[type="submit"]').click();
  await expectToast(/已修改「改过的名字」/);
  assert.equal((await cardNames()).at(-1), "改过的名字");
  await clickToastAction();
  await expectToast(/已撤销/);
  assert.equal((await cardNames()).at(-1), "icon.test 的标题");
});

await step("右键菜单：打开、Esc 关闭、点击「编辑」", async () => {
  await cards().first().click({ button: "right" });
  const menu = page.locator(".menu--context");
  await menu.waitFor();
  assert.deepEqual(await menu.locator(".menu__item").allTextContents(), ["在新标签页打开", "编辑", "删除"]);
  await page.keyboard.press("Escape");
  await until(async () => menu.isHidden(), "Esc 关闭右键菜单");

  await cards().first().click({ button: "right" });
  await menu.locator(".menu__item", { hasText: "编辑" }).click();
  assert.equal(await openDialog().locator(".dialog__title").textContent(), "编辑快捷方式");
  await closeDialog();
});

await step("整理模式：连续删除，一次撤销整批恢复", async () => {
  const before = await cardIds();
  await toolbar("editBtn").click();
  assert.equal(await toolbar("editBtn").getAttribute("aria-pressed"), "true");
  await expectToast(/整理模式/);
  await page.locator("#shortcuts.is-editing").waitFor();
  await shot("03-edit-mode");

  await cards().nth(1).locator(".shortcut__badge--remove").click();
  await expectToast(/已删除「/);
  await cards().nth(1).locator(".shortcut__badge--remove").click();
  await expectToast(/已删除 2 个快捷方式/);
  assert.equal(await cards().count(), 5);

  await clickToastAction();
  await expectToast(/已恢复 2 个快捷方式/);
  assert.deepEqual(await cardIds(), before, "恢复后顺序与删除前完全一致");
});

await step("整理模式：点击卡片打开编辑弹窗而不是跳转", async () => {
  await cards().first().locator(".shortcut__link").click();
  assert.equal(await openDialog().locator(".dialog__title").textContent(), "编辑快捷方式");
  assert.equal(page.url(), newtabUrl);
  await closeDialog();
});

await step("整理模式：拖拽排序，可撤销，松手不会误触发点击", async () => {
  const before = await cardIds();
  const from = await tileCenter(0);
  const to = await tileCenter(2);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 8, { steps: 3 });
  await page.mouse.move(to.x + 20, to.y, { steps: 15 });
  // 等让位动画播完，再微动一下，让落点按最终布局重新计算
  await page.waitForTimeout(350);
  await page.mouse.move(to.x + 22, to.y, { steps: 2 });
  await page.waitForTimeout(100);
  assert.equal(await page.locator("#shortcuts .drag-placeholder").count(), 1, "拖拽中应有占位块");
  await page.mouse.up();

  const expected = [before[1], before[2], before[0], ...before.slice(3)];
  await until(async () => JSON.stringify(await cardIds()) === JSON.stringify(expected), "第 1 个被拖到第 3 个之后");
  await expectToast(/已调整顺序/);
  assert.equal(await page.locator(".drag-placeholder").count(), 0, "松手后占位块应被移除");
  assert.equal(await page.locator("body > .shortcut").count(), 0, "被拖的卡片应回到网格里");
  await page.waitForTimeout(500);
  assert.equal(await dialogCount(), 0, "拖拽松手不应打开编辑弹窗");

  await clickToastAction();
  await until(async () => JSON.stringify(await cardIds()) === JSON.stringify(before), "撤销后恢复原顺序");

  await toolbar("editBtn").click();
  assert.equal(await toolbar("editBtn").getAttribute("aria-pressed"), "false");
  assert.equal(await page.locator("#shortcuts.is-editing").count(), 0);
});

await step("搜索引擎管理：添加自定义引擎；提示条在弹窗打开时仍可点击", async () => {
  await openEngineManager();
  const dialog = openDialog();
  assert.equal(await dialog.locator(".engine-row").count(), 6);

  await dialog.locator('button[type="submit"]').click();
  await until(async () => /请填写搜索引擎名称/.test(await dialog.locator(".form-error").textContent()), "空名称报错");

  await dialog.locator("#engine-name").fill("测试引擎");
  await dialog.locator("#engine-url").fill("search.test/?q=%s");
  await dialog.locator('button[type="submit"]').click();
  await expectToast(/已添加搜索引擎「测试引擎」/);
  assert.equal(await dialog.locator(".engine-row").count(), 7);
  assert.equal(await dialog.locator(".engine-row").last().locator(".letter-badge").count(), 1, "自定义引擎用首字徽章");
  await shot("04-dialog-engines");

  // 模态弹窗之外的元素不可点击；提示条必须已经挂进弹窗里才点得到
  await page.locator(".toast__close").click();
  await until(async () => (await toastText()) === null, "点击关闭按钮后提示条消失");
  assert.equal(await dialogCount(), 1, "点提示条不应把弹窗关掉");
});

await step("搜索引擎管理：排序、删除与恢复内置引擎、指定默认引擎", async () => {
  const dialog = openDialog();
  const rowIds = () => dialog.locator(".engine-row").evaluateAll((els) => els.map((el) => el.dataset.engineId));

  const before = await rowIds();
  await dialog.locator('.engine-row[data-engine-id="google"] [data-action="up"]').click();
  await until(async () => (await rowIds())[0] === "google", "谷歌上移到第一位");
  await dialog.locator('.engine-row[data-engine-id="google"] [data-action="down"]').click();
  await until(async () => JSON.stringify(await rowIds()) === JSON.stringify(before), "下移后回到原顺序");
  assert.equal(await dialog.locator(".engine-row").first().locator('[data-action="up"]').isDisabled(), true);

  const restoreBtn = dialog.locator('[data-ref="restoreBtn"]');
  assert.equal(await restoreBtn.isHidden(), true);
  await dialog.locator('.engine-row[data-engine-id="baidu"] [data-action="remove"]').click();
  await expectToast(/已删除搜索引擎「百度」/);
  assert.equal(await dialog.locator(".engine-row").count(), 6);
  await restoreBtn.click();
  await expectToast(/已恢复 1 个内置搜索引擎/);
  assert.equal((await rowIds()).at(-1), "baidu", "恢复的内置引擎补在列表末尾");
  assert.equal(await restoreBtn.isHidden(), true);

  const customId = (await rowIds()).find((id) => id.startsWith("custom:"));
  await dialog.locator('[data-ref="defaultSelect"]').selectOption(customId);
  await expectToast(/已将「测试引擎」设为默认搜索引擎/);
  await closeDialog();
  assert.match(await placeholder(), /测试引擎/, "指定默认引擎后立即切换过去");

  await searchInput().fill("a&b");
  await searchInput().press("Enter");
  await page.waitForURL("https://search.test/?q=a%26b");
  await openNewtab();
});

await step("外观：切换主题与不透明度，并写入首屏提示", async () => {
  await toolbar("appearanceBtn").click();
  const popover = page.locator(".appearance");
  await popover.waitFor();
  assert.equal(await toolbar("appearanceBtn").getAttribute("aria-expanded"), "true");
  const lightBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

  await popover.locator('[data-value="dark"]').click();
  assert.equal(await rootAttr("data-theme"), "dark");
  assert.equal(await popover.locator('[data-value="dark"]').getAttribute("aria-checked"), "true");
  const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.notEqual(darkBg, lightBg, "深色主题下页面底色应该变化");

  await setRange(popover.locator("#appearance-opacity"), 40);
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue("--glass")), "0.4");
  assert.equal(await popover.locator('[data-ref="value"]').textContent(), "40%");
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem("newtab:appearance"))),
    { theme: "dark", glass: 0.4, hiddenModules: [] }
  );
  await shot("05-appearance-dark");

  // 点在页面左下角的空白处（避开快捷方式网格）
  await page.mouse.click(60, 740);
  await until(async () => popover.isHidden(), "点击面板外面关闭");

  await openNewtab();
  assert.equal(await rootAttr("data-theme"), "dark", "刷新后主题保持");
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue("--glass")), "0.4");
  await shot("06-home-dark");
});

let backupFile = "";

await step("备份：导出配置文件", async () => {
  await toolbar("backupBtn").click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    openDialog().locator('[data-ref="exportBtn"]').click()
  ]);
  assert.match(download.suggestedFilename(), /^newtab-backup-\d{4}-\d{2}-\d{2}\.json$/);
  backupFile = path.join(TMP, "backup.json");
  await download.saveAs(backupFile);

  const data = JSON.parse(readFileSync(backupFile, "utf8"));
  assert.equal(data.version, 1);
  assert.equal(data.appName, "clean-newtab");
  assert.equal(data.theme, "dark");
  assert.equal(data.glassOpacity, 40);
  assert.equal(data.shortcuts.length, 7);
  assert.equal(data.customEngines.length, 1);
  assert.equal(data.defaultEngine, data.customEngines[0].id);
  assert.equal(data.enginePrefs.order.length, 7);
  assert.equal(typeof data.wallpaperRandom.enabled, "boolean");
  await closeDialog();
});

await step("备份：恢复默认设置（需要二次确认）", async () => {
  await toolbar("backupBtn").click();
  await openDialog().locator('[data-ref="resetBtn"]').click();
  const confirm = page.locator("dialog.dialog--confirm[open]");
  await confirm.waitFor();
  assert.equal(await dialogCount(), 2, "确认框叠在备份弹窗之上");

  await confirm.locator('[data-ref="cancel"]').click();
  await until(async () => (await dialogCount()) === 1, "取消后只关掉确认框");
  assert.equal(await cards().count(), 7, "取消不应改动数据");

  await openDialog().locator('[data-ref="resetBtn"]').click();
  await confirm.locator('[data-ref="confirm"]').click();
  await expectToast(/已恢复默认设置/);
  await until(async () => (await dialogCount()) === 0, "恢复后弹窗关闭");
  assert.equal(await cards().count(), 6);
  assert.match(await placeholder(), /必应/);
  assert.equal(await rootAttr("data-theme"), "auto");
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue("--glass")), "0.7");
});

await step("备份：导入刚才导出的文件；无效文件在弹窗内报错", async () => {
  await toolbar("backupBtn").click();
  await openDialog().locator('[data-ref="fileInput"]').setInputFiles({
    name: "bad.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"theme":"dark"}')
  });
  await until(async () => /导入失败.*快捷方式/.test(await openDialog().locator(".form-error").textContent()), "缺少快捷方式的文件被拒绝");
  assert.equal(await rootAttr("data-theme"), "auto", "校验失败时不应导入任何一部分");

  await openDialog().locator('[data-ref="fileInput"]').setInputFiles(backupFile);
  await expectToast(/配置已导入/);
  await until(async () => (await dialogCount()) === 0, "导入后弹窗关闭");
  assert.equal(await cards().count(), 7);
  assert.equal((await cardNames()).at(-1), "icon.test 的标题");
  assert.match(await placeholder(), /测试引擎/);
  assert.equal(await rootAttr("data-theme"), "dark");
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue("--glass")), "0.4");
});

await step("外观：切回浅色与默认不透明度", async () => {
  await toolbar("appearanceBtn").click();
  const popover = page.locator(".appearance");
  await popover.locator('[data-value="light"]').click();
  await setRange(popover.locator("#appearance-opacity"), 70);
  assert.equal(await rootAttr("data-theme"), "light");
  await page.keyboard.press("Escape");
  await until(async () => popover.isHidden(), "Esc 关闭外观面板");
});

await step("模块与布局设置：独立弹出窗口不遮挡主页面并实时同步", async () => {
  await toolbar("appearanceBtn").click();
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    page.locator('.appearance [data-ref="layoutBtn"]').click()
  ]);
  watchForProblems(popup, "布局设置窗");
  await popup.waitForSelector("html[data-ready]");
  assert.match(popup.url(), /src\/features\/layout\/layout-settings\.html/);
  assert.equal(await dialogCount(), 0, "主页面不应被模态弹窗遮挡");
  assert.equal(await rootAttr("data-theme", popup), "light", "设置窗口应同步主页面主题");

  // 拖动滑杆仅触发 input 预览时主页面也应实时响应
  await popup.locator("#layout-clock-scale").evaluate((el) => {
    el.value = "125";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await until(async () => (await page.evaluate(() => document.getElementById("clock").style.getPropertyValue("--clock-scale"))) === "1.25", "滑杆拖动实时预览时钟缩放");
  await popup.locator("#layout-clock-scale").evaluate((el) => {
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });

  // 切换开关与样式实时同步回主页面
  await popup.locator('label.switch:has([data-toggle-enabled="clock"])').click();
  await until(async () => await page.locator("#clock").isHidden(), "关闭时钟后主页面实时隐藏");
  await popup.locator('label.switch:has([data-toggle-enabled="clock"])').click();
  await until(async () => !(await page.locator("#clock").isHidden()), "重新开启时钟后主页面恢复显示");

  // 从主页面整理模式把手点击设置时，应复用已有设置窗口并高亮对应分区
  await toolbar("editBtn").click();
  const pageCountBefore = context.pages().length;
  await page.locator('#shortcuts .layout-handle [data-handle-action="settings"]').click();
  await until(async () => await popup.locator('[data-layout-section="shortcuts"].is-focused').count() === 1, "复用已有设置窗口并高亮快捷方式分区");
  assert.equal(context.pages().length, pageCountBefore, "不应重复打开第二个设置窗口");
  await toolbar("editBtn").click();

  // 全部恢复默认后点击「完成」关闭独立设置窗口
  await popup.locator('[data-ref="resetAllBtn"]').click();
  await popup.locator('dialog.dialog--confirm[open] [data-ref="confirm"]').click();
  await until(async () => (await page.evaluate(() => document.getElementById("clock").style.getPropertyValue("--clock-scale"))) === "1", "恢复默认后主页面时钟缩放还原");

  await Promise.all([
    popup.waitForEvent("close"),
    popup.locator('[data-ref="doneBtn"]').click()
  ]);
});

await step("壁纸：浏览列表，点击缩略图设为壁纸", async () => {
  await toolbar("wallpaperBtn").click();
  const dialog = openDialog();
  await until(async () => (await dialog.locator(".wp-card").count()) === WALLPAPER_COUNT_2025_03, "显示最新月份的壁纸");
  assert.equal(await dialog.locator('[data-ref="yearSelect"]').inputValue(), "2025");
  assert.equal(await dialog.locator('[data-ref="monthSelect"]').inputValue(), "03");
  assert.equal(await dialog.locator('[data-ref="count"]').textContent(), `共 ${WALLPAPER_COUNT_2025_03} 张`);
  assert.equal(await dialog.locator('[data-ref="currentBar"]').isHidden(), true);

  await dialog.locator('[data-ref="yearSelect"]').selectOption("2024");
  await until(async () => (await dialog.locator('[data-ref="monthSelect"]').inputValue()) === "12", "切换年份后月份跟着变");
  assert.equal(await dialog.locator(".wp-card").count(), 5);
  await dialog.locator('[data-ref="yearSelect"]').selectOption("2025");

  await dialog.locator(".wp-card").first().click();
  await until(async () => (await rootAttr("data-wallpaper")) !== null, "页面进入壁纸模式");
  await until(async () => /已设为壁纸：2025-03-05/.test(await dialog.locator('[data-ref="status"]').textContent()), "状态行提示成功");
  assert.equal(await dialog.locator(".wp-card.is-active").count(), 1);
  assert.match(await dialog.locator('[data-ref="currentTitle"]').textContent(), /^2025-03-05 · 测试壁纸 1/);
  await until(async () => /本地已下载 1 张/.test(await dialog.locator('[data-ref="cacheInfo"]').textContent()), "缓存信息更新");
  // 前面步骤留下的提示条还没到时间消失，会挡住弹窗底部；截图前关掉
  if ((await toastText()) !== null) await page.locator(".toast__close").click();
  await shot("07-dialog-wallpaper");
});

await step("壁纸：随机更换、年份范围、自动更换开关", async () => {
  const dialog = openDialog();
  await dialog.locator('[data-ref="startSelect"]').selectOption("2024");
  await dialog.locator('[data-ref="endSelect"]').selectOption("2024");
  await until(async () => /随机范围：2024 年/.test(await dialog.locator('[data-ref="randomHint"]').textContent()), "说明文字反映年份范围");

  await dialog.locator('[data-ref="randomBtn"]').click();
  await until(async () => /^2024-12-/.test(await dialog.locator('[data-ref="currentTitle"]').textContent()), "随机结果落在所选年份内");

  await dialog.locator(".switch").click();
  await expectToast(/已开启每 24 小时自动更换/);
  await until(async () => /下次自动更换约在 \d{2}-\d{2} \d{2}:\d{2}/.test(await dialog.locator('[data-ref="randomHint"]').textContent()), "显示下次更换时间");
  await dialog.locator(".switch").click();
  await expectToast(/已关闭自动更换/);
});

await step("壁纸：清理旧壁纸文件（需要二次确认）", async () => {
  const dialog = page.locator("dialog.dialog--wallpaper[open]");
  await until(async () => /本地已下载 2 张/.test(await dialog.locator('[data-ref="cacheInfo"]').textContent()), "已下载两张");
  await dialog.locator('[data-ref="cleanBtn"]').click();
  const confirm = page.locator("dialog.dialog--confirm[open]");
  assert.match(await confirm.locator('[data-ref="message"]').textContent(), /将删除 1 张/);
  await confirm.locator('[data-ref="confirm"]').click();
  await expectToast(/已清理 1 张旧壁纸/);
  await until(async () => /本地已下载 1 张/.test(await dialog.locator('[data-ref="cacheInfo"]').textContent()), "只剩当前这张");
  await closeDialog();
});

await step("壁纸模式的页面外观（浅色 / 深色截图）", async () => {
  await page.waitForTimeout(700);
  await shot("08-home-wallpaper-light");
  await toolbar("appearanceBtn").click();
  await page.locator('.appearance [data-value="dark"]').click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await shot("09-home-wallpaper-dark");
  await toolbar("appearanceBtn").click();
  await page.locator('.appearance [data-value="light"]').click();
  await page.keyboard.press("Escape");
});

await step("多标签页同步：快捷方式、主题、壁纸", async () => {
  const second = await context.newPage();
  watchForProblems(second, "页面 2");
  await openNewtab(second);
  assert.equal(await cards(second).count(), 7);
  await until(async () => (await rootAttr("data-wallpaper", second)) !== null, "新开的页面恢复了壁纸");

  // 在页面 1 添加，页面 2 应同步出现
  await page.bringToFront();
  await page.locator("#shortcuts .shortcut--add").click();
  await openDialog().locator("#shortcut-url").fill("sync.test");
  await openDialog().locator("#shortcut-name").fill("同步测试");
  await openDialog().locator('button[type="submit"]').click();
  await until(async () => (await cards(second).count()) === 8, "页面 2 同步出现新的快捷方式");
  assert.equal((await cardNames(second)).at(-1), "同步测试");

  // 在页面 2 改主题、取消壁纸，页面 1 应同步
  await second.bringToFront();
  await second.locator('#toolbar [data-ref="appearanceBtn"]').click();
  await second.locator('.appearance [data-value="dark"]').click();
  await until(async () => (await rootAttr("data-theme")) === "dark", "页面 1 同步主题");
  await second.keyboard.press("Escape");
  await second.locator('#toolbar [data-ref="wallpaperBtn"]').click();
  await second.locator('dialog[open] [data-ref="clearBtn"]').click();
  await until(async () => (await rootAttr("data-wallpaper")) === null, "页面 1 同步取消壁纸");

  await second.close();
  await page.bringToFront();
});

await step("刷新后状态保持", async () => {
  await openNewtab();
  assert.equal(await cards().count(), 8);
  assert.equal(await rootAttr("data-theme"), "dark");
  assert.equal(await rootAttr("data-wallpaper"), null);
  assert.match(await placeholder(), /测试引擎/);
  assert.equal(await cards().nth(6).locator("img.site-icon").count(), 1, "图标来自本地缓存");
});

await step("全程没有未捕获异常与 console.error", async () => {
  assert.deepEqual(problems, []);
});

// ---------- 收尾 ----------

await browser.close();
rmSync(TMP, { recursive: true, force: true });

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length} / ${results.length} 步通过。截图：${path.relative(process.cwd(), SHOTS)}`);
if (failed.length) {
  console.log(`失败：\n${failed.map((result) => `  - ${result.name}`).join("\n")}`);
  process.exitCode = 1;
}
