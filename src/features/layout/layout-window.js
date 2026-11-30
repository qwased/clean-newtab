export const LAYOUT_SETTINGS_CHANNEL = "clean-newtab:layout-settings";
export const LAYOUT_SETTINGS_PATH = "src/features/layout/layout-settings.html";

const POPUP_WIDTH = 540;
const POPUP_HEIGHT = 740;

function computePopupBounds(hostRect) {
  const availLeft = Number.isFinite(window.screen?.availLeft) ? window.screen.availLeft : 0;
  const availTop = Number.isFinite(window.screen?.availTop) ? window.screen.availTop : 0;
  const availWidth = Number.isFinite(window.screen?.availWidth) ? window.screen.availWidth : 1280;
  const availHeight = Number.isFinite(window.screen?.availHeight) ? window.screen.availHeight : 800;

  const width = Math.round(Math.min(POPUP_WIDTH, Math.max(360, availWidth - 32)));
  const height = Math.round(Math.min(POPUP_HEIGHT, Math.max(420, availHeight - 48)));

  const minLeft = availLeft;
  const maxLeft = availLeft + Math.max(0, availWidth - width);
  const rawLeft = hostRect
    ? hostRect.left + hostRect.width - width - 24
    : availLeft + availWidth - width - 24;
  const left = Math.round(Math.min(maxLeft, Math.max(minLeft, rawLeft)));

  const minTop = availTop;
  const maxTop = availTop + Math.max(0, availHeight - height);
  const rawTop = (hostRect ? hostRect.top : availTop) + 72;
  const top = Math.round(Math.min(maxTop, Math.max(minTop, rawTop)));

  return { width, height, left, top };
}

/**
 * 独立弹出窗口调度器：
 * 在扩展环境中优先通过 chrome.windows.create 打开不遮挡新标签页的 popup 窗口并复用已有实例；
 * 在普通浏览器调试环境下退化为 window.open。
 */
export class LayoutWindowController {
  #windowId = null;
  #popupRef = null;
  #channel;
  #onPreviewSize;
  #onClearPreview;

  /**
   * @param {{
   *   onPreviewSize?: ((moduleId: string, patch: Record<string, number>) => void) | null,
   *   onClearPreview?: ((moduleId?: string | null) => void) | null
   * }} [options]
   */
  constructor({ onPreviewSize = null, onClearPreview = null } = {}) {
    this.#onPreviewSize = onPreviewSize;
    this.#onClearPreview = onClearPreview;
    this.#channel = typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel(LAYOUT_SETTINGS_CHANNEL)
      : null;

    if (this.#channel) {
      this.#channel.addEventListener("message", (event) => {
        const msg = event.data;
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "preview-size") {
          this.#onPreviewSize?.(msg.moduleId, msg.patch);
        } else if (msg.type === "clear-preview") {
          this.#onClearPreview?.(msg.moduleId ?? null);
        }
      });
    }
  }

  /**
   * 打开或前置聚焦独立的「模块与布局设置」窗口。
   * @param {string | null} [focusModuleId]
   * @returns {Promise<{ ok: boolean, reused?: boolean, blocked?: boolean }>}
   */
  async open(focusModuleId = null) {
    const baseUrl = this.#resolveBaseUrl();
    const targetUrl = focusModuleId
      ? `${baseUrl}?focus=${encodeURIComponent(focusModuleId)}`
      : baseUrl;

    if (typeof chrome !== "undefined" && chrome.windows?.create) {
      try {
        const existingId = await this.#findExtensionWindow(baseUrl);
        if (existingId !== null) {
          this.#windowId = existingId;
          await chrome.windows.update(existingId, { focused: true });
          this.#channel?.postMessage({ type: "focus", moduleId: focusModuleId || null });
          return { ok: true, reused: true };
        }

        const currentWin = await chrome.windows.getCurrent().catch(() => null);
        const hostRect = currentWin && Number.isFinite(currentWin.left) && Number.isFinite(currentWin.width)
          ? {
            left: currentWin.left,
            top: Number.isFinite(currentWin.top) ? currentWin.top : 0,
            width: currentWin.width
          }
          : null;
        const bounds = computePopupBounds(hostRect);
        const created = await chrome.windows.create({
          url: targetUrl,
          type: "popup",
          ...bounds,
          focused: true
        });
        if (created?.id !== undefined && (created.width !== bounds.width || created.height !== bounds.height)) {
          await chrome.windows.update(created.id, bounds).catch(() => {});
        }
        this.#windowId = created?.id ?? null;
        return { ok: true, reused: false };
      } catch (err) {
        console.warn("[layout-window] chrome.windows 打开独立设置窗口失败，尝试 window.open:", err);
      }
    }

    if (this.#popupRef && !this.#popupRef.closed) {
      this.#popupRef.focus();
      this.#channel?.postMessage({ type: "focus", moduleId: focusModuleId || null });
      return { ok: true, reused: true };
    }

    const hostRect = Number.isFinite(window.screenX) && Number.isFinite(window.outerWidth)
      ? { left: window.screenX, top: window.screenY, width: window.outerWidth }
      : null;
    const bounds = computePopupBounds(hostRect);
    const features = `popup=yes,width=${bounds.width},height=${bounds.height},left=${bounds.left},top=${bounds.top}`;
    this.#popupRef = window.open(targetUrl, "clean-newtab-layout-settings", features);
    if (!this.#popupRef) {
      return { ok: false, blocked: true };
    }
    return { ok: true, reused: false };
  }

  dispose() {
    this.#channel?.close();
    this.#channel = null;
  }

  #resolveBaseUrl() {
    if (typeof chrome !== "undefined" && chrome.runtime?.getURL) {
      return chrome.runtime.getURL(LAYOUT_SETTINGS_PATH);
    }
    return new URL(`./${LAYOUT_SETTINGS_PATH}`, location.href).href;
  }

  async #findExtensionWindow(baseUrl) {
    if (this.#windowId !== null) {
      try {
        const win = await chrome.windows.get(this.#windowId);
        if (win?.id !== undefined) return win.id;
      } catch {
        this.#windowId = null;
      }
    }

    if (typeof chrome.runtime?.getContexts === "function") {
      try {
        const contexts = await chrome.runtime.getContexts({ contextTypes: ["TAB"] });
        const match = contexts.find((ctx) => ctx.documentUrl?.startsWith(baseUrl) && Number.isInteger(ctx.windowId) && ctx.windowId >= 0);
        if (match) return match.windowId;
      } catch {
        // 忽略上下文查询异常，继续新建窗口
      }
    }
    return null;
  }
}
