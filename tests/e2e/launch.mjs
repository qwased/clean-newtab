/**
 * 端到端测试的公共部分：找到 Playwright、启动加载了本扩展的 Chromium。
 *
 * 环境变量：
 *   PLAYWRIGHT_PATH  playwright 包所在目录（不设置时按常见位置查找）
 *   CHROMIUM_PATH    Chromium 可执行文件（不设置时用 Playwright 自带的 Chromium）
 */
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MANIFEST = JSON.parse(readFileSync(path.join(ROOT, "manifest.json"), "utf8"));

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const appData = process.env.APPDATA || "";
  const candidates = [
    process.env.PLAYWRIGHT_PATH,
    "playwright",
    "playwright-core",
    appData && path.join(appData, "npm/node_modules/playwright"),
    appData && path.join(appData, "npm/node_modules/@playwright/mcp/node_modules/playwright"),
    "/usr/local/lib/node_modules/playwright",
    "/usr/lib/node_modules/playwright"
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {
      // 这个位置没有，试下一个
    }
  }
  throw new Error(
    "找不到 Playwright。请安装（npm i -g playwright && npx playwright install chromium），"
    + "或用环境变量 PLAYWRIGHT_PATH 指向 playwright 包所在目录。"
  );
}

/**
 * 决定用哪个 Chromium。
 * Playwright 升级后，它期望的浏览器版本可能还没下载（本机只有旧版本的目录）。
 * 这时退而使用 ms-playwright 目录里已有的最新一个 Chromium，而不是直接失败。
 * @returns {string | null} 可执行文件路径；null 表示交给 Playwright 自己选
 */
function resolveChromium(chromium) {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  let bundled = "";
  try {
    bundled = chromium.executablePath();
  } catch {
    // 这个版本的 Playwright 不认识自带浏览器的位置，下面按目录查找
  }
  if (bundled && existsSync(bundled)) return null;

  const cacheDirs = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    bundled && path.resolve(bundled, "../../.."),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "ms-playwright"),
    path.join(os.homedir(), ".cache/ms-playwright"),
    path.join(os.homedir(), "Library/Caches/ms-playwright")
  ].filter(Boolean);
  const relativePaths = [
    "chrome-win64/chrome.exe",
    "chrome-win/chrome.exe",
    "chrome-linux64/chrome",
    "chrome-linux/chrome",
    "chrome-mac/Chromium.app/Contents/MacOS/Chromium"
  ];
  for (const dir of cacheDirs) {
    if (!existsSync(dir)) continue;
    const revisions = readdirSync(dir)
      .map((name) => /^chromium-(\d+)$/.exec(name))
      .filter(Boolean)
      .sort((a, b) => Number(b[1]) - Number(a[1]));
    for (const [name] of revisions) {
      for (const relative of relativePaths) {
        const candidate = path.join(dir, name, relative);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

/**
 * 启动 Chromium 并加载本扩展。
 * @param {{ headless?: boolean, colorScheme?: "light" | "dark", viewport?: { width: number, height: number } }} options
 * @returns {Promise<{ context: object, newtabUrl: string, close: () => Promise<void> }>}
 */
export async function launchExtension({
  headless = true,
  colorScheme = "light",
  viewport = { width: 1280, height: 800 }
} = {}) {
  const { chromium } = loadPlaywright();
  const executablePath = resolveChromium(chromium);
  const userDataDir = mkdtempSync(path.join(os.tmpdir(), "clean-newtab-e2e-"));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless,
    // 扩展只能在「新无头模式」或有界面模式下加载；channel: "chromium" 会让 Playwright 选用支持扩展的那个
    ...(executablePath ? { executablePath } : { channel: "chromium" }),
    viewport,
    colorScheme,
    acceptDownloads: true,
    args: [
      `--disable-extensions-except=${ROOT}`,
      `--load-extension=${ROOT}`,
      "--disable-features=DisableLoadExtensionCommandLineSwitch",
      "--no-first-run"
    ]
  });

  const close = async () => {
    await context.close().catch(() => {});
    rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };

  try {
    const extensionId = await findExtensionId(context);
    return { context, newtabUrl: `chrome-extension://${extensionId}/newtab.html`, close };
  } catch (err) {
    await close();
    throw err;
  }
}

/** 本扩展没有后台脚本，拿不到 service worker 的地址，只能换别的办法找扩展 ID */
async function findExtensionId(context) {
  const page = await context.newPage();
  try {
    // 办法一：扩展管理页有权调用 developerPrivate，可以按名称查到 ID
    try {
      await page.goto("chrome://extensions/");
      const id = await page.evaluate((name) => new Promise((resolve) => {
        chrome.developerPrivate.getExtensionsInfo({ includeDisabled: true, includeTerminated: true }, (list) => {
          resolve(list.find((item) => item.name === name)?.id ?? null);
        });
      }), MANIFEST.name);
      if (id) return id;
    } catch {
      // 这个内部 API 可能随版本变化，失败就用办法二
    }

    // 办法二：未打包扩展的 ID 由安装路径的哈希决定，逐个候选试着打开
    for (const id of idCandidatesForPath(ROOT)) {
      try {
        await page.goto(`chrome-extension://${id}/newtab.html`, { timeout: 5000 });
        if (await page.$("#clock")) return id;
      } catch {
        // 不是这个
      }
    }

    // 办法三：新标签页已被本扩展接管，从它的来源里读出 ID
    await page.goto("chrome://newtab/");
    const origin = await page.evaluate(() => location.origin);
    const match = /^chrome-extension:\/\/([a-p]{32})$/.exec(origin);
    if (match) return match[1];
  } finally {
    await page.close();
  }
  throw new Error("扩展没有加载成功：找不到扩展 ID。请确认使用的 Chromium 支持 --load-extension。");
}

function idCandidatesForPath(extensionPath) {
  const toId = (bytes) => [...createHash("sha256").update(bytes).digest("hex").slice(0, 32)]
    .map((char) => String.fromCharCode(97 + parseInt(char, 16)))
    .join("");
  const variants = new Set([extensionPath]);
  if (process.platform === "win32") {
    variants.add(extensionPath[0].toUpperCase() + extensionPath.slice(1));
    variants.add(extensionPath[0].toLowerCase() + extensionPath.slice(1));
  }
  const ids = new Set();
  for (const variant of variants) {
    // Windows 上 Chromium 对宽字符路径（UTF-16LE）求哈希，其它平台是 UTF-8
    ids.add(toId(Buffer.from(variant, "utf16le")));
    ids.add(toId(Buffer.from(variant, "utf8")));
  }
  return [...ids];
}
