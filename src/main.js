/**
 * 组合根：创建服务与视图，并把它们连起来。
 * 这是唯一知道「页面上有哪些功能」的文件；功能模块之间互不引用。
 * 启动顺序的说明见 docs/ARCHITECTURE.md 第 6 节。
 */
import { createPersistentArea, createSessionArea } from "./core/storage.js";
import { Store } from "./core/store.js";
import { collectRefs } from "./lib/dom.js";
import { ContextMenu } from "./ui/context-menu.js";
import { hydrateIcons } from "./ui/icons.js";
import { Toast } from "./ui/toast.js";

import { AppearancePopover } from "./features/appearance/appearance-popover.js";
import { AppearanceService } from "./features/appearance/appearance-service.js";
import { BackupDialog } from "./features/backup/backup-dialog.js";
import { BackupService } from "./features/backup/backup-service.js";
import { Clock } from "./features/clock/clock.js";
import { PluginFiles } from "./features/plugin-manager/plugin-files.js";
import { PluginManagerDialog } from "./features/plugin-manager/plugin-manager-dialog.js";
import { PluginService } from "./features/plugin-manager/plugin-service.js";
import { PluginHost } from "./features/plugin-manager/runtime/plugin-host.js";
import { EngineManagerDialog } from "./features/search/engine-manager-dialog.js";
import { EngineService } from "./features/search/engine-service.js";
import { SearchBar } from "./features/search/search-bar.js";
import { ShortcutDialog } from "./features/shortcuts/shortcut-dialog.js";
import { ShortcutGrid } from "./features/shortcuts/shortcut-grid.js";
import { ShortcutRemover } from "./features/shortcuts/shortcut-remover.js";
import { ShortcutService } from "./features/shortcuts/shortcut-service.js";
import { IconService } from "./features/site-icons/icon-service.js";
import { WallpaperDialog } from "./features/wallpaper/wallpaper-dialog.js";
import { WallpaperLayer } from "./features/wallpaper/wallpaper-layer.js";
import { WallpaperService } from "./features/wallpaper/wallpaper-service.js";

const $ = (selector) => document.querySelector(selector);

// 时钟不依赖任何配置，最先显示
hydrateIcons(document);
new Clock($("#clock")).start();

// 1. 服务。每个服务在构造函数里声明自己的存储键，所以必须先于 store.load()
const store = new Store(createPersistentArea());
const appearance = new AppearanceService(store);
const engines = new EngineService(store, createSessionArea());
const icons = new IconService(store);
const shortcuts = new ShortcutService(store);
const wallpaper = new WallpaperService(store);
const pluginFiles = new PluginFiles();
const plugins = new PluginService(store, pluginFiles);
const backup = new BackupService([appearance, engines, shortcuts, wallpaper]);

await store.load();
appearance.init();
plugins.init();
await engines.init();

// 2. 视图
const toast = new Toast();
const contextMenu = new ContextMenu();
const toolbar = collectRefs($("#toolbar"));

const engineManager = new EngineManagerDialog({ engines, toast });
new SearchBar($("#search"), { engines, onManageEngines: () => engineManager.open() });

const remover = new ShortcutRemover({ shortcuts, toast });
const shortcutDialog = new ShortcutDialog({ shortcuts, icons, toast, onRemove: (id) => remover.remove(id) });
new ShortcutGrid($("#shortcuts"), {
  shortcuts,
  icons,
  toast,
  remover,
  contextMenu,
  editToggle: toolbar.editBtn,
  onAdd: () => shortcutDialog.openForAdd(),
  onEdit: (id) => shortcutDialog.openForEdit(id)
});

new WallpaperLayer($("#wallpaper"), { wallpaper });
const wallpaperDialog = new WallpaperDialog({ wallpaper, toast });
const backupDialog = new BackupDialog({ backup, toast });
const appearancePopover = new AppearancePopover({ appearance, anchor: toolbar.appearanceBtn });

const pluginEnvironment = () => ({
  theme: appearance.theme,
  opacity: appearance.opacity,
  hasWallpaper: document.documentElement.hasAttribute("data-wallpaper")
});
const onPluginEnvironmentChange = (listener) => {
  const emit = () => listener(pluginEnvironment());
  const offAppearance = appearance.on("change", emit);
  const observer = new MutationObserver(emit);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-wallpaper"] });
  return () => {
    offAppearance();
    observer.disconnect();
  };
};
const pluginHost = new PluginHost({
  service: plugins,
  slotRoot: $("#plugin-widgets"),
  environment: pluginEnvironment,
  onEnvironmentChange: onPluginEnvironmentChange,
  notify: (message) => toast.show(message)
});
const pluginManager = new PluginManagerDialog({ plugins, pluginHost, toast });

toolbar.wallpaperBtn.addEventListener("click", () => wallpaperDialog.open());
toolbar.backupBtn.addEventListener("click", () => backupDialog.open());
toolbar.pluginsBtn.addEventListener("click", () => pluginManager.open());
toolbar.appearanceBtn.addEventListener("click", () => appearancePopover.toggle());

// 3. 首屏已就绪。恢复壁纸要读本地文件，放到最后且不阻塞
document.documentElement.dataset.ready = "";
wallpaper.init();
pluginHost.init();
window.addEventListener("pagehide", () => { void pluginHost.dispose(); }, { once: true });
