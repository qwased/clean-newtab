import { createPersistentArea } from "../../core/storage.js";
import { Store } from "../../core/store.js";
import { collectRefs } from "../../lib/dom.js";
import { hydrateIcons } from "../../ui/icons.js";
import { Toast } from "../../ui/toast.js";
import { AppearanceService } from "../appearance/appearance-service.js";
import { PluginFiles } from "../plugin-manager/plugin-files.js";
import { PluginService } from "../plugin-manager/plugin-service.js";
import { LayoutService } from "./layout-service.js";
import { LayoutSettingsPanel } from "./layout-settings-panel.js";
import { LAYOUT_SETTINGS_CHANNEL } from "./layout-window.js";

hydrateIcons(document);

const refs = collectRefs(document.body);
const channel = typeof BroadcastChannel !== "undefined"
  ? new BroadcastChannel(LAYOUT_SETTINGS_CHANNEL)
  : null;

let panel = null;
let pendingFocusModuleId = new URLSearchParams(location.search).get("focus");

if (channel) {
  channel.addEventListener("message", (event) => {
    const msg = event.data;
    if (msg?.type !== "focus") return;
    if (panel) {
      panel.focusSection(msg.moduleId || null);
      window.focus();
    } else {
      pendingFocusModuleId = msg.moduleId || null;
    }
  });
}

const store = new Store(createPersistentArea());
const appearance = new AppearanceService(store);
const layout = new LayoutService(store);
const plugins = new PluginService(store, new PluginFiles());

await store.load();
appearance.init();
layout.init();

const toast = new Toast();
panel = new LayoutSettingsPanel({
  sectionsContainer: refs.body,
  actionsContainer: refs.footer,
  layout,
  plugins,
  toast,
  onDone: () => window.close(),
  onPreviewSize: (moduleId, patch) => {
    channel?.postMessage({ type: "preview-size", moduleId, patch });
  },
  onClearPreview: (moduleId = null) => {
    channel?.postMessage({ type: "clear-preview", moduleId });
  }
});

if (pendingFocusModuleId) {
  panel.focusSection(pendingFocusModuleId);
  pendingFocusModuleId = null;
}

document.documentElement.dataset.ready = "";

window.addEventListener("pagehide", () => {
  channel?.postMessage({ type: "clear-preview", moduleId: null });
  channel?.close();
  panel?.dispose();
}, { once: true });
