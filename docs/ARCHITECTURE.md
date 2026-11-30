# 架构说明

本文说明代码如何分层、各模块负责什么、数据如何流动。读完应该能回答：
「我要改 X，该动哪个文件？」以及「我加的代码该放在哪一层？」

## 1. 设计目标

| 目标 | 做法 |
|---|---|
| 高内聚 | 一个功能的数据规则、状态、界面、样式都放在 `features/<功能>/` 一个目录里 |
| 低耦合 | 功能之间不互相 import 视图；服务通过构造函数注入；跨模块通信只走事件 |
| 易测试 | 数据规则写成纯函数（`*-model.js`），不依赖 DOM 与 chrome API，Node 里直接测 |
| 易扩展 | 新功能 = 新目录 + 在 `main.js` 里接线；不需要改动其它功能 |
| 零构建 | 原生 ES Modules，无打包器、无依赖，改完刷新即可 |

## 2. 分层

```
┌──────────────────────────────────────────────────────────┐
│ main.js  组合根：唯一知道「有哪些功能」的地方               │
├──────────────────────────────────────────────────────────┤
│ features/  功能模块                                       │
│   appearance  backup  clock  layout  plugin-manager       │
│   search  shortcuts  site-icons  wallpaper                │
├───────────────────────────┬──────────────────────────────┤
│ ui/  通用界面组件           │ core/  基础设施               │
│   Dialog Toast ContextMenu │   Emitter  Store  storage    │
│   DragSort icons ...       │                              │
├───────────────────────────┴──────────────────────────────┤
│ lib/  无状态工具函数：url  text  dom  net  errors          │
└──────────────────────────────────────────────────────────┘
```

### 依赖规则（只能向下依赖）

| 层 | 可以 import | 不可以 |
|---|---|---|
| `lib/` | 无（彼此之间也尽量不依赖） | `core/` `ui/` `features/` |
| `core/` | `core/` 内部 | `ui/` `features/` |
| `ui/` | `lib/`、`ui/` 内部 | `core/` `features/`（通用组件不认识业务与存储） |
| `features/` | `lib/` `core/` `ui/`、本功能目录内的文件 | 其它功能的**视图**与**服务实现** |
| `main.js` | 全部 | — |

功能之间需要协作时：

- **需要对方的数据或能力** → 由 `main.js` 把对方的**服务实例**通过构造函数注入
  （例如快捷方式网格需要图标：注入 `IconService`）
- **需要对方变化时做出反应** → 订阅对方服务的事件
- **需要触发对方的界面** → `main.js` 传入回调
  （例如搜索栏的「管理搜索引擎」：`onManageEngines: () => engineManager.open()`）

唯一的例外是 `site-icons`：它是给快捷方式提供图标的**支撑模块**，
`shortcuts` 允许直接 import 它的无状态渲染函数 `createSiteIcon`。
此外，`features/layout/layout-settings.js` 是独立设置页 `layout-settings.html` 的入口组合根（与 `main.js` 类似），会按需装配 `AppearanceService`、`LayoutService` 与 `PluginService`。

## 3. 功能模块的内部结构

每个功能目录按同一套角色划分文件（不是每个功能都有全部角色）：

| 文件 | 角色 | 约束 |
|---|---|---|
| `*-model.js` | **数据规则**：清洗、校验、推导、常量 | 纯函数；不碰 DOM、存储、网络；可在 Node 中测试 |
| `*-service.js` | **状态与行为**：持有状态、读写存储、发网络请求、发事件 | 不创建界面元素、不弹提示；操作结果用返回值表达 |
| 其余（`*-dialog.js` `*-bar.js` `*-grid.js` …） | **视图**：渲染、绑定交互、展示反馈 | 不直接读写存储；只调用服务、订阅服务事件 |
| `*.css` | 本功能独有的样式 | 只用设计令牌，不写死颜色 |

数据流是单向的：

```
用户操作 ──▶ 视图 ──调用──▶ 服务 ──写入──▶ Store ──▶ chrome.storage
                ▲             │
                └── 事件 ─────┘   （服务 emit("change")，视图重绘）
```

服务方法的约定：

- 可能失败的操作返回 `{ ok: true, ... } | { ok: false, error: "给用户看的中文原因" }`，不抛异常。
  服务内部用 `UserError` 区分「可以告诉用户的原因」与程序异常，后者统一换成通用文案（`lib/errors.js`）
- 先同步更新内存并发事件，再等待落盘 —— 界面立刻响应，不被磁盘 IO 拖慢
- 服务不调用 `toast`、不调用 `confirm`：要不要提示、怎么提示由视图决定

## 4. 模块清单

### core/ —— 基础设施

| 文件 | 职责 |
|---|---|
| `emitter.js` | `Emitter`：`on(event, fn)` 返回取消函数，`emit(event, payload)`。服务都继承它 |
| `storage.js` | 存储适配：`createPersistentArea()` / `createSessionArea()`。扩展里用 `chrome.storage.local/session`，直接打开 html 调试时退化为 `localStorage/sessionStorage`。统一接口 `get(defaults)` `set(patch)` `remove(key)` `onChange(fn)` |
| `store.js` | `Store`：带数据清洗与多标签页同步的键值仓库，见第 5 节 |

### lib/ —— 工具函数

| 文件 | 内容 |
|---|---|
| `url.js` | `normalizeUrl` `isValidHttpUrl` `toHttpUrl` `hostnameOf` `originOf` `looksLikeUrl` `isLocalHostname` |
| `text.js` | `clampText` `hashText` `initialOf` `formatBytes` `pad2` |
| `dom.js` | `h()` 创建元素、`collectRefs()` 收集 `data-ref`、`fillSelect()`、`reconcileChildren()`、`prefersReducedMotion()` |
| `net.js` | `withTimeout()` 带总超时的异步任务、`navigateTo()`、`openInNewTab()` |
| `errors.js` | `UserError`（message 可直接展示给用户的错误）、`toUserMessage()` 把任意异常转成用户文案 |

### ui/ —— 通用界面组件

| 文件 | 职责 |
|---|---|
| `icons.js` | 界面图标库（统一的线性图标）。`icon(name)`、`hydrateIcons(root)` 把 `<i data-icon>` 占位符换成 SVG |
| `dialog.js` | `Dialog`：基于原生 `<dialog>` 的弹窗外壳（标题栏、关闭按钮、点遮罩关闭），并维护「当前最上层弹窗」 |
| `confirm.js` | `confirmDialog(options) → Promise<boolean>`，替代 `window.confirm` |
| `toast.js` | `Toast`：底部提示条，支持操作按钮（撤销）与关闭回调 |
| `dismiss.js` | `registerDismissable()`：浮层统一的「点外面 / Esc / 失焦关闭」 |
| `context-menu.js` | `ContextMenu`：通用右键菜单，自动避开视口边缘 |
| `drag-sort.js` | `DragSort`：网格内拖拽排序（占位块 + FLIP 动画），与业务无关 |
| `letter-badge.js` | `createLetterBadge()`：没有图标时的彩色首字徽章 |

### features/ —— 功能模块

| 目录 | 文件 | 职责 |
|---|---|---|
| `clock/` | `clock.js` | 时钟与日期，对齐整分钟/整秒刷新，支持样式尺寸配置与 `dispose()` 卸载 |
| `appearance/` | `appearance-service.js` | 主题、界面不透明度；把结果写到 `<html data-theme>` 与 `--glass` |
| | `appearance-popover.js` | 外观面板（主题三选一、不透明度滑杆、打开模块与布局设置入口） |
| `layout/` | `layout-model.js` | 布局状态规则：内置模块开关/尺寸/样式/位置与插件定位的默认值与清洗 |
| | `layout-service.js` | 布局服务：持久化 `layout` 键、内存尺寸预览、同步首帧隐藏提示 `hiddenModules`、参与备份 |
| | `layout-editor.js` | 统一编辑模式：接管 `editBtn`、内置模块与插件自由拖拽、磁吸与 `ShortcutGrid` 编辑态 |
| | `layout-window.js` | 独立设置窗口调度器：优先通过 `chrome.windows.create` 打开/复用独立 `popup` 窗口，含跨窗口实时预览通信 |
| | `layout-settings-panel.js` | 模块与布局设置表单面板：模块开关、尺寸/样式配置、插件归位与重置确认 |
| | `layout-settings.html` / `.js` | 独立「模块与布局设置」弹出窗口页面：不遮挡新标签页主画布，支持主题同步与实时生效 |
| | `layout-dialog.js` | 「模块与布局设置」弹窗回退兼容层（非扩展环境弹窗被拦截时降级使用） |
| | `layout.css` | 编辑模式外壳、抓手条 `.layout-handle`、磁吸参考线与布局设置页面/弹窗样式 |
| `search/` | `builtin-engines.js` | 内置搜索引擎定义 |
| | `engine-model.js` | 引擎数据规则：清洗、排序、校验、拼搜索地址、挑选启动引擎 |
| | `engine-service.js` | 引擎列表 / 当前引擎 / 默认引擎 |
| | `engine-icon.js` | 引擎图标渲染（内置 SVG 或字母徽章） |
| | `search-bar.js` | 搜索栏与引擎下拉 |
| | `engine-manager-dialog.js` | 搜索引擎管理弹窗 |
| `site-icons/` | `icon-model.js` | 图标缓存规则：清洗、合并、淘汰、MIME 嗅探 |
| | `icon-service.js` | 获取站点图标并缓存为 data URL |
| | `site-icon.js` | `createSiteIcon()`：图标或首字徽章 |
| `shortcuts/` | `shortcut-model.js` | 快捷方式数据规则：清洗、校验、撤销回插、重排 |
| | `shortcut-service.js` | 快捷方式列表的增删改排 |
| | `page-title.js` | 读取网页 `<title>`（限体积、识别编码） |
| | `title-autofill.js` | 网址输入后自动把标题填进名称框（防抖、可取消） |
| | `shortcut-remover.js` | 可撤销的删除：把一轮连续删除攒成一批 |
| | `shortcut-dialog.js` | 添加 / 编辑弹窗 |
| | `shortcut-grid.js` | 快捷方式网格、整理模式、右键菜单 |
| `wallpaper/` | `wallpaper-model.js` | 壁纸数据规则：解析索引、清洗、按年份筛选、随机挑选 |
| | `wallpaper-files.js` | 壁纸文件存取（OPFS 私有目录） |
| | `wallpaper-index.js` | 壁纸索引的下载与本地缓存 |
| | `wallpaper-service.js` | 当前壁纸、下载并应用、随机、24 小时轮换 |
| | `wallpaper-layer.js` | 背景层：把当前壁纸画到页面上 |
| | `wallpaper-dialog.js` | 壁纸浏览弹窗 |
| `backup/` | `backup-service.js` | 汇总各功能的数据做导出 / 导入 / 重置 |
| | `backup-dialog.js` | 备份弹窗 |
| `plugin-manager/` | `plugin-model.js` | 插件包、清单、设置、授权、数据与大小的纯校验规则 |
| | `plugin-files.js` | OPFS 暂存、内容哈希、版本读取与孤儿清理 |
| | `plugin-service.js` | 注册、安装、更新、启停目标、卸载、设置和私有数据 |
| | `plugin-manager-dialog.js` / `plugin-editor-dialog.js` | 第一方管理器、导入复核、编辑器、设置与卸载确认 |
| | `runtime/` | 沙箱实例、RPC 能力代理、槽位与热插拔协调；详见插件专项文档 |

## 5. Store：状态仓库

`Store` 解决三个在 v1 里散落各处的问题：

1. **数据清洗**：存储里的数据可能是旧版本格式、被手工改坏、或来自导入的文件。
   每个键在声明时绑定清洗函数，读入时自动清洗，业务代码拿到的永远是合法值。
2. **同步读取**：启动时 `load()` 一次性读入全部键，之后 `get()` 是同步的。
3. **多标签页同步**：其它标签页写入时触发 `onExternalChange`；自己的写入不会回声。

```js
// 服务在构造函数里声明自己拥有的键
store.define("shortcuts", { fallback: DEFAULT_SHORTCUTS, sanitize: sanitizeShortcuts });
store.onExternalChange("shortcuts", () => this.emit("change", { external: true }));

store.get("shortcuts");               // 同步读
await store.set("shortcuts", next);   // 内存立即生效，Promise 在落盘后完成
await store.patch({ a: 1, b: 2 });    // 原子地写多个键
await store.reload("wallpaperRandom");// 绕过内存重新读盘（跨标签页竞争敏感的数据）
```

`define` 的可选项 `merge(current, incoming)`：外部写入时与当前值合并而不是替换，
用于图标缓存这类多个标签页并发追加的数据。

`readRaw / writeRaw`：读写不进内存、不参与同步的大块数据（壁纸索引缓存），按需懒加载。

`commitChecked(patch)`：先清洗并等待真实落盘，成功后才更新内存；失败会抛出并保留原值。
用于插件安装、更新、卸载等不能虚假报告成功的确认型操作。普通设置仍使用立即更新内存的 `set/patch`。

**键的归属**：一个键只能被一个服务 `define`，重复声明会直接抛错。
全部键见 [DATA.md](DATA.md)。

## 6. 启动流程

```
newtab.html
 ├─ <script src="src/boot.js">        同步：从 localStorage 读外观与 hiddenModules 提示，首帧前套用主题与隐藏属性
 ├─ <link  href="src/styles/index.css">
 └─ <script type="module" src="src/main.js">
      1. 替换静态图标占位符
      2. 创建 Store 与全部服务         各服务在构造函数里 define 存储键（含 LayoutService、BackupService）
      3. await store.load()              一次读入全部配置
      4. appearance.init()、layout.init()、plugins.init()、engines.init()
                                         外观生效；同步 hiddenModules 首帧提示；初始化插件镜像并把 OPFS 孤儿清理延后到空闲时执行；解析启动引擎
      5. 创建 Toast、ContextMenu、WallpaperLayer、`LayoutWindowController`、`PluginHost` 与 `LayoutEditor`
                                         弹窗与浮层（`WallpaperDialog`、`BackupDialog`、`AppearancePopover`、`PluginManagerDialog`、`EngineManagerDialog`、`ShortcutDialog` 及 `LayoutDialog` 回退）全部按需动态 `import()` 并延迟实例化；管理器内部的编辑器、设置与卸载弹窗同样按需创建
      6. 按 `layout.isModuleEnabled(...)` 经 `Promise.all` 并行动态 `import()` 并挂载已启用的内置模块视图（未启用则保持隐藏、不加载 JS 也不请求图标）
         同时订阅 `layout.on("change")`，支持运行时动态挂载、`applyConfig` 与 `dispose()` 卸载
      7. 给 `<html>` 加 `data-ready`（已启用首屏视图就绪即淡入，不被未启用模块阻塞）
      8. `wallpaper.init()`                异步恢复壁纸、启动轮换检查（不阻塞首屏）
      9. `pluginHost.init()`               空闲时恢复已启用插件，并通知 `LayoutEditor` 同步位置与把手（不阻塞首屏）
      10. `pagehide` 时依次销毁 `wallpaper`、`contextMenu`、`layoutWindow`、`layoutEditor` 与 `pluginHost`
```

步骤 2 必须在步骤 3 之前：`load()` 只读取已声明的键。

## 7. 事件一览

| 服务 | 事件 | 载荷 | 含义 |
|---|---|---|---|
| `AppearanceService` | `change` | `{ theme, opacity }` | 主题或不透明度变了 |
| `LayoutService` | `change` | `{ state, external }` | 模块开关、尺寸、样式或位置（含插件定位）变了 |
| `EngineService` | `change` | — | 引擎列表 / 当前引擎 / 默认引擎变了 |
| `IconService` | `change` | `origin \| null` | 某站点图标变了；`null` 表示整体变化 |
| `ShortcutService` | `change` | `{ external }` | 列表变了；`external` 表示来自其它标签页或导入 |
| `WallpaperService` | `change` | — | 当前壁纸变了（含清除） |
| | `settings` | — | 随机 / 轮换设置变了 |
| `PluginService` | `change` | `{ external }` | 注册、启用目标、授权或全局暂停变化 |
| | `settings` | `{ id, settings, external }` | 某插件设置变化 |
| | `data` | `{ id, key, value, external }` | 某插件私有数据变化；运行实例据此收到事件 |
| `PluginHost` | `status` | `{ id, status, error }` | 当前页运行状态变化，不写入存储 |
| | `previewstatus` | `{ status, error }` | 编辑器预览实例状态变化，不写入存储 |
| | `widgetschange` | `HTMLElement[]` | 已挂载插件卡片增减时通知 `LayoutEditor` 刷新 |

## 8. 备份：参与者模式

`BackupService` 不认识任何具体功能。`main.js` 把要参与备份的服务交给它：

```js
const backup = new BackupService([appearance, engines, shortcuts, wallpaper, layout]);
```

每个参与者实现：

| 方法 | 说明 |
|---|---|
| `exportData()` | 返回要写进备份文件的字段（一个普通对象，会被合并到备份根对象） |
| `importData(data)` | 从备份根对象里取自己认识的字段并应用；缺字段就跳过 |
| `reset()` | 恢复默认 |
| `validateImport(data)`（可选） | 返回错误文案或 `null`；任何参与者报错则整个导入中止，不会只导入一半 |

新功能要进备份，只需实现这几个方法并加进数组，`BackupService` 不用改。

## 9. 弹层与顶层（top layer）

- 弹窗用原生 `<dialog>.showModal()`：自带焦点圈定、Esc 关闭、顶层渲染。
- 模态弹窗打开时，**弹窗之外的所有元素都是 inert（不可交互）**，包括后打开的 Popover。
  所以 `Toast` 显示时会把自己挂到「当前最上层的弹窗」里（没有弹窗时挂在 `body`），
  弹窗打开 / 关闭时自动改挂。这段逻辑封装在 `ui/dialog.js`（`topmostDialog`、
  `onDialogStackChange`）与 `ui/toast.js` 里，功能代码不需要关心。
- 下拉菜单、右键菜单、外观面板是普通的绝对 / 固定定位浮层，用 `registerDismissable`
  统一处理关闭；它们只会在没有弹窗时出现。

## 10. 安全约定

- 用户输入（快捷方式名称、引擎名称、网页标题、壁纸标题）**一律用 `textContent` 或
  `h(..., { text })` 写入**，绝不拼进 `innerHTML`。
- `innerHTML` 只用于代码里写死的常量：弹窗模板、`ui/icons.js` 的图标、
  `builtin-engines.js` 的品牌图标。
- 跳转前用 `isValidHttpUrl` 校验，只允许 `http:` / `https:`。
- 抓取标题用 `DOMParser`（不执行脚本、不加载子资源），并限制读取体积。
- 抓取图标限制体积、嗅探文件头、实际解码一次后才缓存。
- 所有 `fetch` 都带 `credentials: "omit"` 与超时。
- 普通扩展页不执行自定义源码；每插件使用一个 manifest sandbox iframe，固定运行器在沙箱内编译代码。
- 沙箱不带 `allow-same-origin`，无 `chrome.*`、父页 DOM 和直接网络；宿主仅按授权代理私有存储、导航、提示与网络。
- 插件 RPC 校验 `event.source`、协议版本、插件/实例 ID、会话令牌、载荷和频率；停用后旧实例请求全部失效。
- 自定义源码只在 OPFS 中保存，安装与更新先回读校验再提交注册表；普通备份不包含可执行插件代码。

插件专项设计与开发规范见 [plugin-system/README.md](plugin-system/README.md)。
