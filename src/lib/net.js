/** 网络与页面跳转工具。 */

/**
 * 给一段异步任务加总超时：task 会收到一个 AbortSignal，超时或 outerSignal 中止时触发。
 * 与只包住 fetch() 不同，这里的计时覆盖「请求 + 读取响应体」整个过程。
 */
export async function withTimeout(timeoutMs, task, outerSignal = null) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) abort();
    else outerSignal.addEventListener("abort", abort, { once: true });
  }
  const timer = setTimeout(abort, timeoutMs);
  try {
    return await task(controller.signal);
  } finally {
    clearTimeout(timer);
    if (outerSignal) outerSignal.removeEventListener("abort", abort);
  }
}

/** 在当前标签页打开 */
export function navigateTo(url) {
  window.location.href = url;
}

/**
 * 在新标签页打开。background=true 时不切换过去。
 * 扩展环境下只有 chrome.tabs.create 能稳定「后台打开」，普通页面退化为 window.open。
 */
export function openInNewTab(url, { background = false } = {}) {
  if (typeof chrome !== "undefined" && chrome.tabs && typeof chrome.tabs.create === "function") {
    try {
      const pending = chrome.tabs.create({ url, active: !background });
      if (pending && typeof pending.catch === "function") pending.catch(() => {});
      return;
    } catch {
      // 浏览器不支持该调用时回退到 window.open
    }
  }
  window.open(url, "_blank", "noopener");
}
