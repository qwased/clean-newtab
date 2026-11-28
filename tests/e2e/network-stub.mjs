/**
 * 端到端测试用的假网络：所有 http(s) 请求都在本地应答，测试不依赖外网，结果可重复。
 *
 *   壁纸索引（…/bing-wallpaper.md）  → 生成的 14 条记录（2025-03 / 2025-02 / 2024-12）
 *   壁纸图片（cn.bing.com/th）        → E2E_WALLPAPER 指定的图片文件；未指定时用生成的渐变图
 *   https://icon.test/favicon.png    → 一张小 PNG（用来测试图标缓存）
 *   其它站点的图标                    → 404（用来测试首字徽章兜底）
 *
 * 注意：只要启用了请求拦截，Playwright 就会自行中止所有以 /favicon.ico 结尾的请求
 * （页面里表现为 fetch 抛 Failed to fetch，路由回调根本不会被调用）。
 * 所以测试用的图标放在第二个候选地址 /favicon.png 上；
 * 「/favicon.ico 直接取到」这条路径要靠 preview.mjs 在真实网络下验证。
 *   其它任何页面                      → 一个标题为「<域名> 的标题」的空页面
 */
import { readFileSync } from "node:fs";
import zlib from "node:zlib";

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    let value = (crc ^ byte) & 0xff;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    crc = (crc >>> 8) ^ value;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** 不依赖任何图像库，生成一张渐变 PNG（看起来像一片黄昏的天空） */
export function gradientPng(width, height) {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const t = y / Math.max(1, height - 1);
    for (let x = 0; x < width; x += 1) {
      const s = x / Math.max(1, width - 1);
      const offset = y * stride + 1 + x * 3;
      raw[offset] = Math.round(40 + 150 * t + 30 * s);
      raw[offset + 1] = Math.round(90 + 90 * t);
      raw[offset + 2] = Math.round(140 - 60 * t + 40 * s);
    }
  }
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // 位深
  header[9] = 2; // 颜色类型：RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

const WALLPAPER_DATES = [
  "2025-03-05", "2025-03-04", "2025-03-03", "2025-03-02", "2025-03-01",
  "2025-02-28", "2025-02-27", "2025-02-26", "2025-02-25",
  "2024-12-31", "2024-12-30", "2024-12-29", "2024-12-28", "2024-12-27"
];

export const WALLPAPER_COUNT_2025_03 = WALLPAPER_DATES.filter((date) => date.startsWith("2025-03")).length;

function wallpaperIndexMarkdown() {
  const lines = WALLPAPER_DATES.map((date, index) => {
    const id = `OHR.E2E${index + 1}_ZH-CN${1000 + index}_UHD.jpg`;
    return `${date} | [测试壁纸 ${index + 1} (© E2E)](https://cn.bing.com/th?id=${id}&rf=LaDigue_UHD.jpg&pid=hp&w=3840&h=2160&rs=1&c=4) `;
  });
  return `## Bing Wallpaper\n${lines.join("\n\n")}\n`;
}

/**
 * 给浏览器上下文装上假网络。
 * @returns {{ requests: string[] }} requests 记录了所有被拦截的请求地址，测试可以据此断言「发没发请求」
 */
export async function installNetworkStub(context) {
  const requests = [];
  const index = wallpaperIndexMarkdown();
  const favicon = gradientPng(32, 32);
  const wallpaper = process.env.E2E_WALLPAPER
    ? { body: readFileSync(process.env.E2E_WALLPAPER), contentType: "image/jpeg" }
    : { body: gradientPng(960, 540), contentType: "image/png" };

  await context.route(/^https?:\/\//, async (route) => {
    const url = new URL(route.request().url());
    requests.push(url.href);

    if (url.pathname.endsWith("/bing-wallpaper.md")) {
      return route.fulfill({ status: 200, contentType: "text/plain; charset=utf-8", body: index });
    }
    if (url.hostname === "cn.bing.com") {
      return route.fulfill({ status: 200, contentType: wallpaper.contentType, body: wallpaper.body });
    }
    if (/\/(favicon\.(ico|png)|apple-touch-icon\.png)$/.test(url.pathname)) {
      return url.hostname === "icon.test" && url.pathname === "/favicon.png"
        ? route.fulfill({ status: 200, contentType: "image/png", body: favicon })
        : route.fulfill({ status: 404, contentType: "text/plain", body: "" });
    }
    return route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><meta charset="utf-8"><title>${url.hostname} 的标题</title><p>e2e stub</p>`
    });
  });

  return { requests };
}
