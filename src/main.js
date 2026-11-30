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

import { AppearanceService } from "./features/appearance/appearance-service.js";
import { BackupService } from "./features/backup/backup-service.js";
import { LayoutEditor } from "./features/layout/layout-editor.js";
import { LayoutService } from "./features/layout/layout-service.js";
import { LayoutWindowController } from "./features/layout/layout-window.js";
import { PluginFiles } from "./features/plugin-manager/plugin-files.js";
import { PluginService } from "./features/plugin-manager/plugin-service.js";
import { PluginHost } from "./features/plugin-manager/runtime/plugin-host.js";
import { EngineService } from "./features/search/engine-service.js";
import { ShortcutService } from "./features/shortcuts/shortcut-service.js";
import { IconService } from "./features/site-icons/icon-service.js";
import { WallpaperLayer } from "./features/wallpaper/wallpaper-layer.js";
import { WallpaperService } from "./features/wallpaper/wallpaper-service.js";

const $ = (selector) => document.querySelector(selector);

hydrateIcons(document);

// 1. 服务。每个服务在构造函数里声明自己的存储键，所以必须先于 store.load()
const store = new Store(createPersistentArea());
const appearance = new AppearanceService(store);
const engines = new EngineService(store, createSessionArea());
const icons = new IconService(store);
const shortcuts = new ShortcutService(store);
const wallpaper = new WallpaperService(store);
const layout = new LayoutService(store);
const pluginFiles = new PluginFiles();
const plugins = new PluginService(store, pluginFiles);
const backup = new BackupService([appearance, engines, shortcuts, wallpaper, layout]);

await store.load();
appearance.init();
layout.init();
plugins.init();
await engines.init();

// 2. 视图与按需加载的内置模块
const toast = new Toast();
const contextMenu = new ContextMenu();
const stage = $(".stage");
const toolbar = collectRefs($("#toolbar"));
const clockEl = $("#clock");
const searchEl = $("#search");
const shortcutsEl = $("#shortcuts");
const pluginWidgetsEl = $("#plugin-widgets");

const layoutWindow = new LayoutWindowController({
  onPreviewSize: (moduleId, patch) => layout.previewModuleSize(moduleId, patch),
  onClearPreview: (moduleId = null) => layout.clearPreview(moduleId)
});

let layoutDialogPromise = null;
const openLayoutDialog = async (focusModuleId = null) => {
  if (!layoutDialogPromise) {
    layoutDialogPromise = import("./features/layout/layout-dialog.js")
      .then(({ LayoutDialog }) => new LayoutDialog({ layout, plugins, toast }));
  }
  const dialog = await layoutDialogPromise;
  dialog.open(focusModuleId);
};

const openLayoutSettings = async (focusModuleId = null) => {
  const result = await layoutWindow.open(focusModuleId);
  if (!result.ok) {
    await openLayoutDialog(focusModuleId);
  }
};

new WallpaperLayer($("#wallpaper"), { wallpaper });

let wallpaperDialogPromise = null;
const openWallpaperDialog = async () => {
  if (!wallpaperDialogPromise) {
    wallpaperDialogPromise = import("./features/wallpaper/wallpaper-dialog.js")
      .then(({ WallpaperDialog }) => new WallpaperDialog({ wallpaper, toast }));
  }
  const dialog = await wallpaperDialogPromise;
  dialog.open();
};

let backupDialogPromise = null;
const openBackupDialog = async () => {
  if (!backupDialogPromise) {
    backupDialogPromise = import("./features/backup/backup-dialog.js")
      .then(({ BackupDialog }) => new BackupDialog({ backup, toast }));
  }
  const dialog = await backupDialogPromise;
  dialog.open();
};

let appearancePopoverPromise = null;
const toggleAppearancePopover = async () => {
  if (!appearancePopoverPromise) {
    appearancePopoverPromise = import("./features/appearance/appearance-popover.js")
      .then(({ AppearancePopover }) => new AppearancePopover({
        appearance,
        anchor: toolbar.appearanceBtn,
        onOpenLayout: () => { void openLayoutSettings(); }
      }));
  }
  const popover = await appearancePopoverPromise;
  popover.toggle();
};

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
  slotRoot: pluginWidgetsEl,
  environment: pluginEnvironment,
  onEnvironmentChange: onPluginEnvironmentChange,
  notify: (message) => toast.show(message)
});

let pluginManagerPromise = null;
const openPluginManager = async () => {
  if (!pluginManagerPromise) {
    pluginManagerPromise = import("./features/plugin-manager/plugin-manager-dialog.js")
      .then(({ PluginManagerDialog }) => new PluginManagerDialog({ plugins, pluginHost, toast }));
  }
  const dialog = await pluginManagerPromise;
  dialog.open();
};

const tokens = { clock: 0, search: 0, shortcuts: 0 };
let clockView = null;
let searchView = null;
let engineManagerPromise = null;
let shortcutsView = null;
let remover = null;
let shortcutDialogPromise = null;
let booted = false;

const openEngineManager = async () => {
  if (!engineManagerPromise) {
    engineManagerPromise = import("./features/search/engine-manager-dialog.js")
      .then(({ EngineManagerDialog }) => new EngineManagerDialog({ engines, toast }));
  }
  const dialog = await engineManagerPromise;
  dialog.open();
};

const getShortcutDialog = () => {
  if (!shortcutDialogPromise) {
    shortcutDialogPromise = import("./features/shortcuts/shortcut-dialog.js")
      .then(({ ShortcutDialog }) => new ShortcutDialog({
        shortcuts,
        icons,
        toast,
        onRemove: (id) => remover.remove(id)
      }));
  }
  return shortcutDialogPromise;
};

const layoutEditor = new LayoutEditor({
  layout,
  editBtn: toolbar.editBtn,
  stage,
  pluginWidgetsRoot: pluginWidgetsEl,
  toast,
  onToggleShortcutsEditing: (editing) => shortcutsView?.setEditing(editing),
  onOpenModuleSettings: (moduleId) => { void openLayoutSettings(moduleId); },
  pluginHost
});

async function syncClock(cfg) {
  if (!layout.isModuleEnabled("clock") || cfg?.enabled === false) {
    tokens.clock += 1;
    if (clockView) {
      clockView.dispose();
      clockView = null;
      if (booted) layoutEditor.refresh();
    }
    clockEl.hidden = true;
    return;
  }
  if (clockView) {
    clockView.applyConfig(cfg);
    if (booted && cfg?.position?.mode === "free") layoutEditor.refresh();
    return;
  }
  const token = ++tokens.clock;
  const { Clock } = await import("./features/clock/clock.js");
  if (token !== tokens.clock) return;
  const latestCfg = layout.getModule("clock");
  if (!latestCfg || !layout.isModuleEnabled("clock")) {
    clockEl.hidden = true;
    return;
  }
  clockView = new Clock(clockEl, latestCfg);
  clockView.start();
  if (booted) layoutEditor.refresh();
}

async function syncSearch(cfg) {
  if (!layout.isModuleEnabled("search") || cfg?.enabled === false) {
    tokens.search += 1;
    if (searchView) {
      searchView.dispose();
      searchView = null;
      if (booted) layoutEditor.refresh();
    }
    searchEl.hidden = true;
    return;
  }
  if (searchView) {
    searchView.applyConfig(cfg);
    if (booted && cfg?.position?.mode === "free") layoutEditor.refresh();
    return;
  }
  const token = ++tokens.search;
  const { SearchBar } = await import("./features/search/search-bar.js");
  if (token !== tokens.search) return;
  const latestCfg = layout.getModule("search");
  if (!latestCfg || !layout.isModuleEnabled("search")) {
    searchEl.hidden = true;
    return;
  }
  searchView = new SearchBar(searchEl, {
    engines,
    onManageEngines: () => { void openEngineManager(); },
    config: latestCfg
  });
  if (booted) layoutEditor.refresh();
}

async function syncShortcuts(cfg) {
  if (!layout.isModuleEnabled("shortcuts") || cfg?.enabled === false) {
    tokens.shortcuts += 1;
    if (shortcutsView) {
      shortcutsView.dispose();
      shortcutsView = null;
      if (booted) layoutEditor.refresh();
    }
    remover?.discard();
    shortcutsEl.hidden = true;
    return;
  }
  if (shortcutsView) {
    shortcutsView.applyConfig(cfg);
    if (booted && cfg?.position?.mode === "free") layoutEditor.refresh();
    return;
  }
  const token = ++tokens.shortcuts;
  const [{ ShortcutGrid }, { ShortcutRemover }] = await Promise.all([
    import("./features/shortcuts/shortcut-grid.js"),
    import("./features/shortcuts/shortcut-remover.js")
  ]);
  if (token !== tokens.shortcuts) return;
  const latestCfg = layout.getModule("shortcuts");
  if (!latestCfg || !layout.isModuleEnabled("shortcuts")) {
    shortcutsEl.hidden = true;
    return;
  }
  if (!remover) {
    remover = new ShortcutRemover({ shortcuts, toast });
  } else {
    remover.discard();
  }
  shortcutsView = new ShortcutGrid(shortcutsEl, {
    shortcuts,
    icons,
    toast,
    remover,
    contextMenu,
    editToggle: null,
    onAdd: () => { void getShortcutDialog().then((dialog) => dialog.openForAdd()); },
    onEdit: (id) => { void getShortcutDialog().then((dialog) => dialog.openForEdit(id)); },
    config: latestCfg
  });
  if (layoutEditor.isEditing) {
    shortcutsView.setEditing(true);
  }
  if (booted) layoutEditor.refresh();
}

layout.on("change", ({ state }) => {
  void syncClock(state.modules.clock);
  void syncSearch(state.modules.search);
  void syncShortcuts(state.modules.shortcuts);
});

const initialModules = layout.getState().modules;
await Promise.all([
  syncClock(initialModules.clock),
  syncSearch(initialModules.search),
  syncShortcuts(initialModules.shortcuts)
]);
booted = true;
layoutEditor.refresh();

toolbar.wallpaperBtn.addEventListener("click", () => { void openWallpaperDialog(); });
toolbar.backupBtn.addEventListener("click", () => { void openBackupDialog(); });
toolbar.pluginsBtn.addEventListener("click", () => { void openPluginManager(); });
toolbar.appearanceBtn.addEventListener("click", () => { void toggleAppearancePopover(); });

// 3. 首屏已就绪。恢复壁纸与挂载插件放到最后且不阻塞
document.documentElement.dataset.ready = "";
wallpaper.init();
pluginHost.init();
window.addEventListener("pagehide", () => {
  wallpaper.dispose();
  contextMenu.dispose();
  layoutWindow.dispose();
  layoutEditor.dispose();
  void pluginHost.dispose();
}, { once: true });
