/** 自定义插件端到端测试：真实 Chromium、真实 MV3 沙箱、真实 OPFS 与 chrome.storage。 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchExtension } from "./launch.mjs";
import { installNetworkStub } from "./network-stub.mjs";

const ID = "local.example.e2e";
const SOURCE = `definePlugin({
  async activate(context) {
    const title = document.createElement("h2");
    title.id = "plugin-title";
    title.textContent = "第一版";
    const input = document.createElement("textarea");
    input.id = "note";
    input.setAttribute("aria-label", "测试便签");
    input.value = await context.storage.get("note", "");
    const save = document.createElement("button");
    save.id = "save";
    save.type = "button";
    save.textContent = "保存";
    const status = document.createElement("span");
    status.id = "status";
    save.addEventListener("click", async () => {
      await context.storage.set("note", input.value);
      status.textContent = "已保存";
      await context.host.notify("插件数据已保存");
    }, { signal: context.signal });
    context.onEnvironmentChange((value) => {
      document.documentElement.dataset.testTheme = value.theme;
    });
    context.root.replaceChildren(title, input, save, status);
  }
});`;

const tmp = mkdtempSync(path.join(os.tmpdir(), "clean-newtab-plugin-e2e-"));
const shots = path.join(process.cwd(), "tests/e2e/screenshots");
mkdirSync(shots, { recursive: true });
const browser = await launchExtension({ headless: !process.env.E2E_HEADED });
const { context, newtabUrl } = browser;
context.setDefaultTimeout(12000);
await installNetworkStub(context);
const page = context.pages()[0] ?? await context.newPage();
const problems = [];
page.on("pageerror", (error) => problems.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error" && !/Failed to load resource/.test(message.text())) problems.push(message.text());
});

const manager = page.locator("dialog.dialog--plugins[open]");
const editor = page.locator("dialog.dialog--plugin-editor[open]");
const widget = page.frameLocator("#plugin-widgets .plugin-widget__frame");
const preview = page.frameLocator(".dialog--plugin-editor .plugin-preview__mount iframe");
const row = () => page.locator(`.plugin-row[data-plugin-id="${ID}"]`);

async function until(check, label, timeout = 10000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (error) { last = error; }
    await page.waitForTimeout(60);
  }
  throw new Error(`等待超时：${label}${last ? `（${last.message}）` : ""}`);
}

async function openNewtab(target = page) {
  await target.goto(newtabUrl);
  await target.waitForSelector("html[data-ready]");
}

async function shot(name) {
  await page.evaluate(() => Promise.race([
    Promise.allSettled(document.getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
      .map((animation) => animation.finished)),
    new Promise((resolve) => setTimeout(resolve, 2000))
  ]));
  await page.screenshot({ path: path.join(shots, name) });
}

async function openManager() {
  if (await manager.count()) return;
  await page.locator('#toolbar [data-ref="pluginsBtn"]').click();
  await manager.waitFor();
}

async function closeManager() {
  await manager.locator('[data-ref="dialogClose"]').click();
  await manager.waitFor({ state: "hidden" });
}

async function waitRunning() {
  await until(async () => (await row().locator(".plugin-row__status").textContent()) === "运行中", "插件状态为运行中");
}

async function fillSource(value) {
  await editor.locator('[data-ref="sourceInput"]').fill(value);
}

async function step(name, run) {
  const started = Date.now();
  await run();
  console.log(`  ✔ ${name} (${Date.now() - started}ms)`);
}

try {
  console.log(`\n扩展页面：${newtabUrl}\n`);
  await step("零插件首屏不创建沙箱", async () => {
    await openNewtab();
    assert.equal(await page.locator("#plugin-widgets iframe").count(), 0);
    assert.equal(await page.locator("#plugin-widgets").isHidden(), true);
  });

  await step("手动预览、新建、保存并启用，真实沙箱运行", async () => {
    await openManager();
    await manager.locator('[data-ref="newBtn"]').click();
    await editor.waitFor();
    await editor.locator('[data-ref="idInput"]').fill(ID);
    await editor.locator('[data-ref="nameInput"]').fill("E2E 便签");
    await editor.locator('[data-ref="settingsInput"]').fill(JSON.stringify([
      { key: "greeting", type: "string", title: "问候语", default: "你好", maxLength: 20 }
    ]));
    await fillSource(SOURCE);
    await editor.locator('[data-ref="previewBtn"]').click();
    await preview.locator("#plugin-title").waitFor();
    assert.equal(await page.locator("#plugin-widgets iframe").count(), 0, "预览不能挂载到首页正式槽位");
    await editor.locator('[data-ref="previewSection"]').scrollIntoViewIfNeeded();
    await shot("plugin-editor-preview.png");
    await editor.locator('[data-ref="saveEnableBtn"]').click();
    await editor.waitFor({ state: "hidden" });
    await waitRunning();
    await shot("plugin-manager.png");
    await closeManager();
    await widget.locator("#plugin-title").waitFor();
    assert.equal(await widget.locator("#plugin-title").textContent(), "第一版");
    assert.equal(await page.locator("#plugin-title").count(), 0, "插件 DOM 不能进入宿主页面");
    assert.equal(await page.locator("#plugin-widgets iframe").count(), 1);
  });

  await step("沙箱无扩展存储和父页 DOM 访问", async () => {
    const frame = page.frames().find((entry) => entry.parentFrame() === page.mainFrame() && entry.url().includes("sandbox.html"));
    assert.ok(frame);
    const result = await frame.evaluate(() => {
      let parentBlocked = false;
      try { void window.parent.document; } catch { parentBlocked = true; }
      return {
        parentBlocked,
        noStorage: typeof chrome === "undefined" || !chrome.storage,
        noRuntimeMessaging: typeof chrome === "undefined" || !chrome.runtime?.sendMessage
      };
    });
    assert.deepEqual(result, { parentBlocked: true, noStorage: true, noRuntimeMessaging: true });
  });

  await step("私有存储与主题环境同步", async () => {
    await widget.locator("#note").fill("跨刷新保留");
    await widget.locator("#save").click();
    await widget.locator("#status").filter({ hasText: "已保存" }).waitFor();
    const stored = await page.evaluate(async (id) => (await chrome.storage.local.get("pluginData")).pluginData[id], ID);
    assert.equal(stored.note, "跨刷新保留");
    await page.locator('#toolbar [data-ref="appearanceBtn"]').click();
    await page.locator('.appearance [data-value="dark"]').click();
    await until(async () => {
      const frame = page.frames().find((entry) => entry.parentFrame() === page.mainFrame() && entry.url().includes("sandbox.html"));
      return frame && await frame.evaluate(() => document.documentElement.dataset.theme === "dark");
    }, "沙箱同步深色主题");
    await page.keyboard.press("Escape");
  });

  await step("声明式设置由第一方弹窗保存并同步", async () => {
    await openManager();
    await row().locator('[data-action="settings"]').click();
    const settings = page.locator("dialog.dialog--plugin-settings[open]");
    await settings.waitFor();
    await settings.locator('[data-setting-key="greeting"]').fill("来自设置");
    await settings.locator('[data-ref="settingsSave"]').click();
    await settings.waitFor({ state: "hidden" });
    const stored = await page.evaluate(async (id) => (await chrome.storage.local.get("pluginSettings")).pluginSettings[id], ID);
    assert.equal(stored.greeting, "来自设置");
    await closeManager();
  });

  await step("刷新后从 OPFS 与私有存储恢复", async () => {
    await openNewtab();
    await widget.locator("#plugin-title").waitFor();
    assert.equal(await widget.locator("#note").inputValue(), "跨刷新保留");
  });

  await step("编辑保存触发热更新，不刷新宿主页面", async () => {
    await openManager();
    await row().locator('[data-action="edit"]').click();
    await editor.waitFor();
    await fillSource(SOURCE.replace("第一版", "第二版"));
    await editor.locator('[data-ref="saveBtn"]').click();
    await editor.waitFor({ state: "hidden" });
    await waitRunning();
    await closeManager();
    await until(async () => (await widget.locator("#plugin-title").textContent()) === "第二版", "出现第二版沙箱");
    assert.equal(await page.locator("#plugin-widgets iframe").count(), 1);
    assert.equal(await widget.locator("#note").inputValue(), "跨刷新保留");
  });

  const exported = path.join(tmp, "exported.json");
  await step("导出为可重新解析的插件包", async () => {
    await openManager();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      row().locator('[data-action="export"]').click()
    ]);
    assert.match(download.suggestedFilename(), /\.cnp\.json$/);
    await download.saveAs(exported);
    const pkg = JSON.parse(readFileSync(exported, "utf8"));
    assert.equal(pkg.manifest.id, ID);
    assert.match(pkg.files["plugin.js"], /第二版/);
  });

  await step("多标签页同步启停", async () => {
    const second = await context.newPage();
    await openNewtab(second);
    const secondWidget = second.frameLocator("#plugin-widgets .plugin-widget__frame");
    await secondWidget.locator("#plugin-title").waitFor();
    await openManager();
    await manager.locator(".plugin-manager__global").click();
    await until(async () => (await page.locator("#plugin-widgets iframe").count()) === 0
      && (await second.locator("#plugin-widgets iframe").count()) === 0, "两个页面同步全局暂停");
    await manager.locator(".plugin-manager__global").click();
    await widget.locator("#plugin-title").waitFor();
    await secondWidget.locator("#plugin-title").waitFor();
    await row().locator(".plugin-row__enable").click();
    await until(async () => (await second.locator("#plugin-widgets iframe").count()) === 0, "第二页同步停用");
    await row().locator(".plugin-row__enable").click();
    await secondWidget.locator("#plugin-title").waitFor();
    await second.close();
  });

  await step("卸载保留数据，再导入同一包恢复数据", async () => {
    await openManager();
    await row().locator('[data-action="uninstall"]').click();
    const confirm = page.locator("dialog.dialog--plugin-uninstall[open]");
    await confirm.waitFor();
    await confirm.locator('[data-ref="uninstallConfirm"]').click();
    await until(async () => (await row().count()) === 0, "注册行已删除");
    assert.equal(await page.locator("#plugin-widgets iframe").count(), 0);
    await manager.locator('[data-ref="fileInput"]').setInputFiles(exported);
    await editor.waitFor();
    assert.match(await editor.locator('[data-ref="reviewTitle"]').textContent(), /安装前复核/);
    await editor.locator('[data-ref="saveEnableBtn"]').click();
    await editor.waitFor({ state: "hidden" });
    await waitRunning();
    await closeManager();
    await until(async () => (await widget.locator("#note").inputValue()) === "跨刷新保留", "重装恢复保留的数据");
  });

  await step("窄屏管理器与插件首页不横向溢出", async () => {
    await page.setViewportSize({ width: 360, height: 780 });
    await openManager();
    await shot("plugin-manager-mobile.png");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await closeManager();
    await shot("plugin-home-mobile.png");
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  await step("激活失败只标记对应插件，并可单独卸载", async () => {
    const brokenId = "local.example.broken";
    const brokenPackage = {
      format: "clean-newtab-plugin",
      formatVersion: 1,
      manifest: {
        id: brokenId,
        name: "预期失败插件",
        version: "1.0.0",
        description: "用于错误隔离测试",
        author: "",
        apiVersion: 1,
        permissions: [],
        hosts: [],
        contributes: { widget: { slot: "main.afterShortcuts", size: "half" } },
        settings: []
      },
      files: { "plugin.js": 'throw new Error("预期激活失败");', "style.css": "" }
    };
    await openManager();
    await manager.locator('[data-ref="fileInput"]').setInputFiles({
      name: "broken.cnp.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(brokenPackage))
    });
    await editor.waitFor();
    await editor.locator('[data-ref="saveBtn"]').click();
    await editor.waitFor({ state: "hidden" });
    const brokenRow = page.locator(`.plugin-row[data-plugin-id="${brokenId}"]`);
    await brokenRow.locator(".plugin-row__enable").click();
    await until(async () => (await brokenRow.locator(".plugin-row__status").textContent()) === "错误", "失败插件进入错误状态");
    assert.match(await brokenRow.locator(".plugin-row__error").textContent(), /预期激活失败/);
    assert.equal(await row().locator(".plugin-row__status").textContent(), "运行中", "正常插件不受影响");
    await brokenRow.locator('[data-action="uninstall"]').click();
    const confirm = page.locator("dialog.dialog--plugin-uninstall[open]");
    await confirm.locator('[data-ref="uninstallConfirm"]').click();
    await until(async () => (await brokenRow.count()) === 0, "失败插件已卸载");
    await until(async () => await widget.locator("#plugin-title").isVisible()
      && (await widget.locator("#plugin-title").textContent()) === "第二版", "卸载其他插件后运行中小组件不重载");
  });

  await step("彻底卸载清理源码注册和私有数据", async () => {
    await openManager();
    await row().locator('[data-action="uninstall"]').click();
    const confirm = page.locator("dialog.dialog--plugin-uninstall[open]");
    await confirm.locator('[data-ref="deleteData"]').check({ force: true });
    await confirm.locator('[data-ref="uninstallConfirm"]').click();
    await until(async () => (await row().count()) === 0, "插件彻底卸载");
    const data = await page.evaluate(async (id) => (await chrome.storage.local.get("pluginData")).pluginData[id], ID);
    assert.equal(data, undefined);
    await closeManager();
    assert.equal(await page.locator("#plugin-widgets iframe").count(), 0);
    assert.equal(await page.locator("#plugin-widgets").isHidden(), true);
  });

  await step("全程没有未捕获异常或 console.error", async () => {
    assert.deepEqual(problems, []);
  });
  console.log("\n自定义插件 E2E 全部通过。");
} catch (error) {
  console.error(`\n插件 E2E 失败：${error.stack || error}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
