/**
 * 首屏引导脚本（同步、非模块，在 <head> 里最先执行）。
 *
 * 正式配置存在 chrome.storage 里，只能异步读取；如果等它读完再套主题，
 * 深色模式用户每次开新标签页都会先看到一帧浅色。
 * 外观服务每次应用外观时会把结果抄一份到 localStorage，这里在首帧之前同步读回来。
 *
 * 约定见 src/features/appearance/appearance-service.js 的 BOOT_HINT_KEY。
 */
(function applyAppearanceHint() {
  try {
    var hint = JSON.parse(localStorage.getItem("newtab:appearance") || "null");
    if (!hint || typeof hint !== "object") return;
    var root = document.documentElement;
    if (hint.theme === "auto" || hint.theme === "light" || hint.theme === "dark") {
      root.dataset.theme = hint.theme;
    }
    if (typeof hint.glass === "number" && hint.glass > 0 && hint.glass <= 1) {
      root.style.setProperty("--glass", String(hint.glass));
    }
    if (Array.isArray(hint.hiddenModules)) {
      var hideKeys = {
        clock: "hideClock",
        search: "hideSearch",
        shortcuts: "hideShortcuts"
      };
      for (var i = 0; i < hint.hiddenModules.length; i++) {
        var id = hint.hiddenModules[i];
        if (Object.prototype.hasOwnProperty.call(hideKeys, id)) {
          root.dataset[hideKeys[id]] = "1";
        }
      }
    }
  } catch (err) {
    // 读不到就用默认外观，等主程序加载后再纠正
  }
})();
