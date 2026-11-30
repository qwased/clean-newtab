# 自定义插件管理器：总体技术方案

> 状态：V1 已按本文架构实现；后续增强仍以本文的风险边界为约束。
> 目标是在 Clean Newtab v2 的模块化、零依赖、零构建架构上，增加自定义插件的 **编写、导入安装、启用运行、停用、热更新、导出与卸载**。
> 配套文档：[插件开发与 API](./DEVELOPMENT.md) · [美术风格指南](./STYLE_GUIDE.md)

## 1. 结论先行

推荐采用：

> **第一方插件管理器 + 每插件独立 MV3 sandbox iframe + 静态打包运行器 + `postMessage` 能力代理 + OPFS 源码仓 + `Store` 注册表同步。**

核心边界：

1. `newtab.html` 和 `src/main.js` 所在的可信扩展页面**不执行用户源码**。
2. 扩展包内置固定的 `sandbox.html / sandbox.js`，只有这个沙箱运行器使用 `new Function` 编译用户源码。
3. 每个插件一个 iframe；插件 DOM、CSS、全局变量和异常都留在自己的实例里。
4. 宿主只开放白名单槽位与窄 RPC API，不暴露任意 DOM、`chrome.*`、完整 `Store` 或通用特权命令。
5. 安装默认不执行；停用/更新/卸载通过撤销实例路由并销毁 iframe 完成，无需刷新新标签页或重载扩展。
6. 插件启动排在首屏完成之后；没有安装插件时，现有页面路径和视觉保持不变。

这条路线与项目的「功能目录自治、组合根接线、服务事件、单向数据流、原生模块、无运行时依赖」兼容，不需要引入框架或打包器。

## 2. 对现有架构的判断

| 现有基础 | 源码依据 | 对插件系统的意义 |
|---|---|---|
| `main.js` 是唯一组合根 | [`src/main.js`](../../src/main.js#L1-L25) | 只在这里装配管理器、宿主和少量回调，不让功能互相引用 |
| 服务先于 `store.load()` 创建 | [`src/main.js`](../../src/main.js#L32-L47)、[`ARCHITECTURE.md`](../../docs/ARCHITECTURE.md#L191-L213) | `PluginService` 必须在加载前声明注册表、设置和数据键 |
| 功能模块按 model / service / view / CSS 自治 | [`ARCHITECTURE.md`](../../docs/ARCHITECTURE.md#L56-L81) | 新增 `features/plugin-manager/`，不改搜索、快捷方式等内部实现 |
| `Emitter.on()` 返回取消函数 | [`src/core/emitter.js`](../../src/core/emitter.js#L5-L29) | 宿主可集中登记并解除环境、注册表和存储订阅 |
| `Store` 提供清洗、同步内存和跨标签页事件 | [`src/core/store.js`](../../src/core/store.js#L30-L45)、[`src/core/store.js`](../../src/core/store.js#L80-L116) | 注册表与设置沿用现有机制，运行时状态则只保存在当前页面 |
| 存储键只有一个所有者，动态值需先清洗 | [`src/core/store.js`](../../src/core/store.js#L24-L33)、[`DATA.md`](../../docs/DATA.md#L5-L27) | 不让插件自行 `define`；用一个受限 map 按插件 ID 隔离数据 |
| `Dialog` / `Toast` 已处理弹窗栈和顶层挂载 | [`src/ui/dialog.js`](../../src/ui/dialog.js#L31-L40)、[`src/ui/toast.js`](../../src/ui/toast.js#L13-L16) | 管理器和提示直接复用，不另写浮层体系 |
| 设计令牌和层叠层已经统一 | [`src/styles/tokens.css`](../../src/styles/tokens.css#L8-L69)、[`src/styles/index.css`](../../src/styles/index.css#L13-L24) | 沙箱运行时复用同一令牌源，第一方管理器进入 `features` 层 |
| OPFS 已用于本地大文件 | [`src/features/wallpaper/wallpaper-files.js`](../../src/features/wallpaper/wallpaper-files.js#L5-L27) | 插件源码同样放 OPFS；但不跨功能导入壁纸专用模块 |
| 发布包自动包含整个 `src/` | [`scripts/package.mjs`](../../scripts/package.mjs#L15-L18) | 沙箱 HTML/JS/CSS 放在 `src/` 内即可，无需改打包包含列表 |
| 第三方插件仍需独立销毁与熔断边界 | [`Clock.dispose()`](../../src/features/clock/clock.js#L64-L87) | 内置模块现已支持按需 `dispose()` 卸载；第三方代码清理由沙箱与宿主熔断负责，不与内置模块混用 |

### 2.1 一个必须补强的存储细节

当前 `ChromeArea.set()` 捕获写入异常后只 `console.warn`，调用方无法知道是否真正落盘；`WebArea` 也采用类似行为。[`src/core/storage.js`](../../src/core/storage.js#L33-L38)

这对普通设置的即时预览可以接受，但对「安装成功 / 卸载成功」不够。实施时应**新增**持久化成功后才提交内存的 `Store.commitChecked()`（或等价方法）及适配器 checked 写入路径，同时保留现有 `set()/patch()` 行为，避免影响其它功能。安装、版本指针切换、授权变更和卸载使用该路径；测试替身也要能模拟写入失败。

## 3. 范围与非目标

### 3.1 V1 要完整实现

- 管理器：列表、搜索、状态、启用开关、错误详情、全局暂停。
- 编写：基本信息、权限、JavaScript、CSS 编辑；草稿、手动预览、保存并热重启。
- 安装：本地 `.cnp.json` 导入、静态校验、权限和来源确认、源码查看。
- 运行：每插件独立沙箱、一个受控页面槽位、主题同步、私有存储、受限提示。
- 热插拔：启用、停用、连续操作协调、异常隔离、更新和可选回滚。
- 卸载：停用并撤销实例；选择保留或删除私有数据；导出源码包。
- 同步：注册表、设置和私有数据沿用现有多标签页同步。
- 安全：默认无网络；显式 `hosts` 和权限；消息、大小、频率和响应体验证。

### 3.2 V1 明确不做

- 不做在线插件市场、远程静默安装、自动下载更新或远程配置驱动执行。
- 不做后台常驻、`chrome.alarms`、任意 Service Worker 任务或跨标签页单例。
- 不开放宿主搜索、快捷方式、壁纸、备份服务的任意读写。
- 不让插件向工具栏、时钟、搜索框或任意 CSS 选择器自由注入。
- 不引入 ZIP 解析、代码编辑器框架、前端框架或构建链。
- 不承诺沙箱能限制 CPU/内存，也不承诺任意第三方代码「安全」。

## 4. 总体架构

```text
可信扩展页面 newtab.html
│
├─ main.js（组合根）
│  ├─ PluginService ──────── Store ──────── chrome.storage.local
│  │    ├─ 注册表 / 授权 / 设置 / 私有数据       ├─ pluginRegistry
│  │    └─ change / external change             ├─ pluginSettings
│  │                                              └─ pluginData
│  ├─ PluginManagerDialog / PluginEditorDialog
│  │    └─ Dialog / Toast / confirmDialog / h / icons
│  │
│  └─ PluginHost（首屏完成后启动，不 await 阻塞首屏）
│       ├─ SlotRegistry：main.afterShortcuts
│       ├─ ApiBroker：storage / environment / notify / navigation / network
│       └─ PluginInstance × N：instanceId、状态机、超时、RPC 路由、销毁
│                    │
│                    │ postMessage（结构化、可校验、可撤销）
│                    ▼
│            sandbox iframe（每插件一个，opaque origin）
│            ├─ 静态 sandbox.html / sandbox.js / sandbox.css
│            ├─ 共享 tokens / controls / reduced-motion
│            ├─ new Function 编译本地传入的 plugin.js
│            └─ definePlugin → activate(context) / deactivate()
│
└─ OPFS：插件源码与样式，暂存区 + 内容寻址版本目录
```

### 4.1 三种代码的信任边界

| 代码 | 能访问宿主 DOM | 能用 `chrome.*` | 能执行用户源码 | 说明 |
|---|---:|---:|---:|---|
| 现有功能与管理器 | 是，按现有模块约定 | 是 | **否** | 保持当前扩展页 CSP |
| 可信 `PluginHost / ApiBroker` | 只操作受控挂载点 | 通过注入能力 | **否** | 验证来源、权限、载荷和生命周期 |
| 第三方插件 | 只能访问自己的 iframe | 否 | 是，由静态沙箱运行器编译 | 无同源访问、无直接存储或网络 |

**关键原则：** 插件传入什么数据，就等于把什么数据交给了插件；默认只传自己的清单、设置和环境，不传快捷方式、历史、壁纸文件或其它插件数据。

## 5. 为什么选择 MV3 sandbox，而不是其它方式

Chrome MV3 普通扩展页默认 CSP 为 `script-src 'self'; object-src 'self'`，不能通过清单把 `unsafe-eval`、远程脚本或 Blob/Data 脚本源加入普通扩展页。官方 sandbox 页则允许 `'unsafe-eval'`，代价是进入 opaque origin、没有扩展 API，只能通过消息与宿主协作。

| 方案 | 判断 | 原因 |
|---|---|---|
| 在 `newtab.html` 中 `eval/new Function` | **不采用** | 违反普通扩展页 CSP，也没有 DOM/权限隔离 |
| 动态 `<script>`、HTTPS / Blob / Data `import()` | **不采用** | 不是 CSP 绕过；扩大加载面，清理与依赖解析复杂 |
| 直接操作宿主 DOM + Shadow DOM | **不采用** | Shadow DOM 不是脚本或权限安全边界，也无法可靠撤销所有副作用 |
| 所有插件共享一个沙箱 | **不采用** | 一个插件可干扰其它插件，单实例故障影响面过大 |
| `chrome.userScripts` | **用途不匹配** | 面向普通网页用户脚本，有权限和用户开关成本，不是自有新标签页 UI 插件运行器 |
| 每插件独立 sandbox iframe | **推荐** | 官方支持沙箱编译；DOM/CSS/全局状态独立，销毁边界清晰 |
| Worker + 声明式视图 | **后续增强** | 更容易强制终止逻辑，但 V1 直接 DOM 开发体验会被声明式协议取代 |

沙箱页不能使用 `allow-same-origin`，也不能试图恢复父页同源访问。`postMessage` 不是把完整宿主对象传过去，而是传递经过结构化克隆和 schema 校验的请求/响应。

## 6. 建议目录与职责

全部运行文件放在 `src/`，继续满足零构建和现有打包脚本：

```text
src/features/plugin-manager/
├─ plugin-model.js             # 纯函数：包/清单/权限/大小/数据清洗、权限差异
├─ plugin-service.js           # Emitter：注册表、设置、安装/更新/卸载协调、跨页同步
├─ plugin-files.js             # OPFS：暂存、回读校验、版本目录、孤儿清理
├─ plugin-manager-dialog.js    # 第一方管理器视图
├─ plugin-editor-dialog.js     # 新建、编辑、草稿、导出；不直接操作 DOM 沙箱
├─ plugin-manager.css          # 第一方管理器与受控槽位样式
└─ runtime/
   ├─ plugin-host.js           # 当前页面的实例协调器；订阅服务，按目标状态 reconcile
   ├─ plugin-instance.js       # 一个 iframe 的创建、握手、激活、停止、销毁
   ├─ api-broker.js            # 能力白名单、授权、限频、超时、数据校验
   ├─ message-protocol.js      # 纯函数：协议版本、消息 schema、载荷限制
   ├─ slot-registry.js         # 槽位白名单和挂载，不接收任意选择器
   ├─ sandbox.html             # 固定打包页面，不含用户 HTML
   ├─ sandbox.js               # 固定运行器；new Function 只存在于此
   └─ sandbox.css              # 透明背景、根节点、运行时组件和尺寸协调
```

依赖规则保持单向：

- `plugin-model.js` 不依赖 DOM、OPFS 或 Chrome API，可用 Node 测试。
- `plugin-service.js` 不创建视图、不调用 Toast；操作返回 `{ ok, ... } | { ok, error }`。
- 管理器视图只调用服务和由 `main.js` 注入的预览回调。
- `runtime/` 不 import 其它功能的服务实现；外观、壁纸状态、提示和网络能力由组合根注入。
- 第三方插件永远不 import 上述宿主文件。

## 7. 对宿主页面的最小改动

### 7.1 `newtab.html`：一个管理入口和一个槽位

```html
<!-- 工具栏内增加第一方管理入口，图标名可由 puzzle 表示 -->
<button type="button" class="icon-btn" data-ref="pluginsBtn"
        title="自定义插件" aria-label="自定义插件" aria-haspopup="dialog">
  <i data-icon="puzzle"></i>
</button>

<!-- 放在 #shortcuts 后，仍是 .stage 的子元素 -->
<section class="plugin-widgets" data-plugin-slot="main.afterShortcuts"
         aria-label="自定义插件" hidden></section>
```

这是唯一开放的 V1 内容槽位。槽位名是协议，插件不能提供 CSS 选择器来改变挂载位置。

### 7.2 `src/main.js`：只在组合根接线

```js
// store.load() 之前：只声明键，不读源码、不创建 iframe
const plugins = new PluginService(store);

// store.load()、外观初始化和第一方视图创建之后
const pluginHost = new PluginHost({
  plugins,
  slots,
  environment: () => ({ /* 从 appearance / wallpaper 派生 */ }),
  notify: (message) => toast.show(message)
});
const pluginManager = new PluginManagerDialog({ plugins, pluginHost, toast });
toolbar.pluginsBtn.addEventListener("click", () => pluginManager.open());

// 保持现有首屏逻辑
document.documentElement.dataset.ready = "";
wallpaper.init();

// 不 await；可在空闲回调中逐个恢复已启用插件
pluginHost.init();
```

`PluginService` 创建时机遵循 [`main.js` 当前顺序](../../src/main.js#L32-L47)。`pluginHost.init()` 必须在 `data-ready` 之后执行，插件网络、OPFS 和编译均不得阻塞时间、搜索与快捷方式首屏。

### 7.3 其它接线

- `src/ui/icons.js`：增加固定 `puzzle` 线性图标，不接收插件 SVG。
- `src/styles/index.css`：只增加第一方 `plugin-manager.css` 的 `features` 层导入。
- `manifest.json`：增加 `sandbox.pages` 和专用 sandbox CSP；不放宽普通 `extension_pages`。
- `scripts/package.mjs`：无需修改，运行器已经位于 `src/`。
- `BackupService`：无需修改。普通备份默认不含插件源码、授权和私有数据，插件单独导出。

现有 `search/`、`shortcuts/`、`wallpaper/`、`appearance/` 的内部逻辑不需要为第三方插件增加钩子。

## 8. MV3 清单与 CSP 建议

```json
{
  "sandbox": {
    "pages": ["src/features/plugin-manager/runtime/sandbox.html"]
  },
  "content_security_policy": {
    "sandbox": "sandbox allow-scripts; script-src 'self' 'unsafe-eval'; object-src 'none'; base-uri 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'none'; connect-src 'none'; media-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'"
  }
}
```

实施要求：

- 普通扩展页保持现有默认 CSP，不添加 `'unsafe-eval'`、远程源、Blob 或 Data 脚本源。
- 沙箱运行器脚本必须是扩展包内固定文件；只有插件代码字符串走 `new Function`。
- iframe 元素同时设置 `sandbox="allow-scripts"`；不要添加 `allow-same-origin`、`allow-popups`、`allow-top-navigation`、`allow-modals`、`allow-forms` 或 `allow-downloads`。
- 官方默认 sandbox CSP 允许 forms/popups/modals，且并未替本方案关闭所有网络通道；因此应使用上面的最小化自定义 CSP，而不是直接沿用默认值。
- V1 无 Worker，所以 `worker-src 'none'`；若以后增加 Worker，需要重新审查 CSP 和执行模型。
- `connect-src 'none'` 只约束沙箱直接联网。宿主代理的网络请求仍需独立执行来源授权、超时和大小限制。

## 9. 运行协议

### 9.1 消息信封

```ts
type PluginMessage = {
  channel: "clean-newtab-plugin";
  protocolVersion: 1;
  pluginId: string;
  instanceId: string;       // 每次激活重新生成
  sessionToken: string;     // 每次激活重新生成，用于路由和拒绝旧消息
  requestId?: string;
  type: string;
  payload: unknown;
};
```

建议消息类型：

| 方向 | 类型 |
|---|---|
| 沙箱 → 宿主 | `ready`、`running`、`error`、`request`、`stopped`、`resize` |
| 宿主 → 沙箱 | `init`、`response`、`event`、`stop` |

### 9.2 握手与激活

1. 宿主创建 iframe 和随机 `instanceId/sessionToken`，把插件 ID 与这组标识放入沙箱 URL 的 fragment，供固定运行器构造首条 `ready`，同时注册一次性路由。
2. 固定沙箱运行器加载后发送带有上述标识的 `ready`。
3. 宿主只向该 `iframe.contentWindow` 发送 `init`，携带源码、样式、清单、已授权能力、设置和环境快照。
4. 沙箱注入环境、编译源码、取得唯一定义并调用 `activate(context)`。
5. 成功后发送 `running`；编译、握手或激活失败发送 `error`，宿主显示状态并保留重试入口。
6. 后续 RPC 校验插件 ID、实例 ID、令牌、请求 ID、当前状态、权限、载荷大小和频率。

由于沙箱是 opaque origin，父到子通常需要使用 `"*"` 作为 `targetOrigin`；这不是向所有窗口广播，仍必须直接发送到该实例的 `contentWindow`。子到父在获得宿主精确 origin 后使用该 origin。任何方向都不能只凭 `origin: "null"` 判断身份。

父页接收消息至少检查 `event.source === instance.iframe.contentWindow`；`sessionToken` 用于撤销和防止迟到的旧实例消息，不被视为防御插件自身的秘密。必要时可在初次握手后转移 `MessagePort`，但 schema 和权限校验仍不可省略。

### 9.3 RPC 约束

- 所有载荷必须是允许的结构化数据；拒绝函数、DOM、Symbol、循环结构和原型污染键。
- 每次请求有 ID、超时和响应大小限制；实例销毁时统一拒绝未完成 Promise。
- `ApiBroker` 先检查注册表是否仍存在、实例是否仍是当前代，再执行能力。
- 卸载、停用和更新后，旧实例的迟到响应只被忽略，不得触发宿主 UI 或写入。
- 不存在 `method: "chrome"`、`method: "eval"`、任意属性路径调用或任意 CSS 选择器挂载。

## 10. 数据与文件设计

### 10.1 `Store` 键

| 键 | 内容 | 持久化说明 |
|---|---|---|
| `pluginRegistry` | `PluginRecord[]` | 元数据、当前版本指针、启用目标、授权；不含源码和运行状态 |
| `pluginSettings` | `{ [pluginId]: object }` | 由清单生成表单并校验 |
| `pluginData` | `{ [pluginId]: object }` | RPC 私有数据，按键清洗和限额 |
| `pluginPrefs` | `{ enabled: boolean }` | 全局暂停开关；默认启用插件系统但不自动启用新插件 |

```ts
type PluginRecord = {
  id: string;
  manifest: PluginManifest;
  installedAt: number;
  updatedAt: number;
  enabled: boolean;
  contentHash: string;
  previousContentHash?: string;
  grants: {
    permissions: string[];
    hosts: string[];
  };
};
```

`idle / starting / running / stopping / error`、iframe、AbortController、RPC 请求和定时器只存在当前页面，不进入持久存储。

### 10.2 OPFS 布局

```text
plugins/
├─ .staging/<random-install-id>/   # 未提交安装，启动时清理
└─ <id-hash>/
   ├─ <content-hash>/plugin.js
   ├─ <content-hash>/style.css
   └─ <content-hash>/manifest.json
```

- ID 和文件名先经过白名单或哈希处理，绝不把包内路径直接拼进 OPFS。
- 安装采用「暂存写入 → 关闭写入流 → 回读与哈希校验 → checked 提交注册表指针」。
- 注册表是生效指针；崩溃留下暂存或孤儿目录不会被执行，下次启动清理。
- 新版至少保留到完整性验证完成；只有无引用的旧版本才进入垃圾回收。
- 不直接复用 `wallpaper-files.js` 的壁纸目录和文件名规则，避免功能反向耦合。

### 10.3 备份边界

普通备份继续只保存第一方配置。插件源码、授权和私有数据默认不进入 [`BackupService`](../../src/features/backup/backup-service.js#L15-L58)：

- 导入普通配置不会安装或执行第三方代码。
- 插件通过 `.cnp.json` 单独导出源码包。
- 私有数据若以后支持导出，必须使用单独动作和明确选择。
- 「恢复默认设置」是否停用全部插件应由产品提示明确；首版建议只增加独立的「暂停全部插件」，不隐式删除插件。

## 11. 热插拔状态机

每个插件只有一个操作队列，目标状态始终是「注册表是否存在 + enabled + contentHash + 全局开关」。每次变化重新 reconcile，而不是让多个安装/启用/卸载回调并发操作同一 iframe。

```text
未安装 ──安装成功──▶ disabled
disabled ──enable──▶ starting ──成功──▶ running
starting ──失败──▶ error ──重试──▶ starting
running/starting/error ──disable──▶ stopping ──▶ disabled
任意状态 ──uninstall──▶ 撤销授权/实例 ──▶ 未安装
running ──新 contentHash──▶ stopping ──▶ starting（新实例）
```

### 11.1 停止顺序

1. 将实例标记为失效，拒绝新 RPC，解除路由。
2. 中止 `AbortSignal` 和宿主侧网络、定时器、等待任务。
3. 调用沙箱 `deactivate/onDispose`，只等待一个短促的宽限期。
4. 移除 iframe、DOM 挂载、对象 URL、订阅、Pending Promise 和实例引用。
5. 宿主状态回到 `idle`；后续迟到消息无法命中路由。

重复停止必须幂等；快速「启用 → 停用 → 启用」只能留下最后一代实例。卸载期间收到的启用请求不得复活插件。

### 11.2 热更新

- 先暂存并校验新包，再停止旧实例；不让两个版本同时运行。
- 权限/hosts 增加时保持禁用并展示差异，重新授权后才能运行。
- 新实例使用新 `instanceId`，旧响应全部作废。
- 新版激活失败时记录错误并提供回滚；不要把语法错误或插件异常误判为宿主损坏。

### 11.3 多标签页

- 每个标签页有自己的状态机和 iframe。
- `Store.onExternalChange` 只改变目标状态，由各页自行 reconcile。
- 运行状态、错误堆栈和临时预览不跨页同步。
- 私有数据支持外部变化通知；同键并发写采用最后写入生效，不宣称事务一致性。

## 12. 权限与安全策略

### 12.1 最小能力

| 能力 | 默认 | 约束 |
|---|---|---|
| 自己的沙箱 DOM/CSS | 开启 | 只在受控 iframe 内 |
| 主题、透明度、是否有壁纸 | 开启 | 只读环境快照和变化事件，不传壁纸内容 |
| 宿主 Toast | 开启 | 纯文本、200 字、限频，复用顶层处理 |
| 自动高度协调 | 开启 | 宿主夹取范围，禁止无限撑高 |
| 私有存储 | `storage` 权限 | 按 ID 隔离、JSON 校验、配额、外部变化事件 |
| 打开网址 | `navigation` 权限 | 仅 http(s)、限频，可对导入插件追加确认 |
| 网络 | `hosts` 授权 | 宿主代理、无凭据、来源/方法/头/大小/超时校验，并拒绝自动重定向 |

当前清单已有 `host_permissions: "*://*/*"`。[`manifest.json`](../../manifest.json#L16-L21) 因此**绝不能把任意 fetch 直接代理给插件**：即使浏览器层已经允许，业务代理仍必须只放行插件声明且用户批准的来源。

### 12.2 安装与更新提示

- 安装前展示作者、ID、版本、权限、hosts、源码哈希和源码查看入口。
- 「作者」只是包内声明；哈希只是完整性信息，不显示为「官方」「安全」或「已审核」。
- 安装后默认停用；启用是独立用户动作。
- 同 ID 导入必须显式确认更新；新增权限必须重新授权。
- 插件元数据、源码、网络结果和错误进入宿主视图时，一律用 `textContent`、`.value` 或 `h(..., { text })`，延续[现有安全约定](../../docs/ARCHITECTURE.md#L262-L275)。

### 12.3 沙箱不是资源配额系统

- `Promise.race` 和超时只能处理异步无响应，**不能可靠中断同步死循环**。
- iframe 隔离权限和 DOM，但不保证独立 CPU、内存或进程。
- 因此 V1 适合用户自己编写、明确导入并审查的本地插件，不应包装成无需审核即可安全运行的商城。
- 若未来需要运行不可信插件或硬中止保证，应优先评估「DedicatedWorker 纯逻辑 + 声明式视图」，而不是继续放宽宿主能力。
- 全局暂停用于普通故障恢复；若页面已被同步死循环阻塞，不能承诺管理器仍能响应。

### 12.4 商店与隐私

沙箱是官方允许的动态代码执行方式之一，但不等于自动符合 Chrome Web Store 政策。远程插件索引、代码下载、自动更新、数据披露和隐私政策必须在发布前单独审核。V1 只支持本地编写/导入，默认无网络，最符合项目当前「纯本地、无追踪」的定位。

## 13. 管理器与视觉方案摘要

详细规范见 [STYLE_GUIDE.md](./STYLE_GUIDE.md)，落地时遵守以下不可变项：

1. 管理器复用 `Dialog / Toast / confirmDialog / .btn / .input / .switch / .tag`。
2. 首页插件只进入 `main.afterShortcuts`，宽屏 `half/full` 网格，窄屏单列。
3. 沙箱通过静态 `<link>` 复用宿主 `tokens.css` 和基础控件样式，由环境消息设置自己的 `data-theme`、`--glass`、`data-wallpaper`。
4. 沙箱根背景透明，插件卡片按内容选择 `--surface` 或 `--surface-solid`；不得让 iframe 产生突兀白底。
5. 第三方 CSS 只在各自 iframe 内生效；不以全局 cascade layer、Shadow DOM 或正则清洗冒充安全隔离。
6. 明暗色、壁纸、减少动态、键盘焦点和 320px 窄屏都纳入验收。
7. 插件不能创造第二套主题色、全局浮层、远程字体、动画广告或误导性的安全徽章。

## 14. 分阶段实施路线

### 阶段 A：协议与纯规则

- 新建 `plugin-model.js`、包格式、manifest 校验、权限差异、配额常量。
- 新建 `message-protocol.js`、状态迁移纯函数和错误码。
- 为存储适配器增加兼容的 checked 提交路径，并让 `FakeArea` 可模拟失败。
- 输出合法/非法包、原型污染、超限、权限变化和状态竞争单元测试。

**完成标准：** 不加载 DOM 就能验证包、协议和状态机；未执行任何插件代码。

### 阶段 B：最小沙箱运行时

- 增加 manifest sandbox、固定运行器、每插件 iframe、握手和销毁。
- 注册 `main.afterShortcuts`，实现 `definePlugin/activate/deactivate/onDispose`。
- 实现环境同步、自动高度、纯文本 Toast；暂不开放网络。
- 用一个本地示例插件验证启用、停用、异常、更新和卸载。

**完成标准：** 首屏不被阻塞；无需刷新即可启停；旧实例 RPC 全部失效；主页面 CSP 未放宽。

### 阶段 C：管理器和编辑器

- 增加工具栏入口、插件列表、状态、搜索、全局暂停和错误详情。
- 增加本地包导入、权限确认、源码查看、导出、卸载数据选择。
- 增加基本信息/权限/JS/CSS 编辑、草稿预览和「应用并重启」。
- 接入 OPFS 暂存、回读校验、版本切换、孤儿清理和 checked 注册表提交。

**完成标准：** 用户不接触控制台即可完成编写、安装、运行、导出和卸载。

### 阶段 D：私有数据与受控能力

- 增加 `storage`、`navigation` 和按 hosts 授权的网络代理。
- 完成请求头白名单、无凭据、流式大小限制、超时、限频和自动重定向拒绝。
- 完成多标签页启停、设置、私有数据与卸载同步。
- 保持默认无网络；未声明能力的插件走完全离线路径。

**完成标准：** 权限差异、跨页竞争、旧实例写入和网络失败均有确定行为。

### 阶段 E：视觉、回归与发布审查

- 补齐单元、集成和 E2E；执行现有全部测试。
- 检查浅色、深色、壁纸、透明度、窄屏、键盘和减少动态。
- 验证发布 zip 中包含固定沙箱文件且不包含用户已安装源码。
- 更新架构、数据、开发、备份与隐私文档；若计划上架，单独做商店政策审核。

## 15. 测试计划

### 15.1 单元测试

- `plugin-model.test.js`：合法包、未知字段、ID/版本、空源码、超长、路径遍历、原型污染、hosts 和权限差异。
- `message-protocol.test.js`：版本、类型、载荷、请求 ID、大小、非 JSON 值、伪造字段。
- `plugin-host` 状态 reducer：重复启停、停止幂等、卸载中启用、更新中停用、旧代响应、错误重试。
- `storage`：按 ID 隔离、配额、串行写、外部变化、写入失败、卸载后旧实例拒绝写入。
- `plugin-files` 的可抽离纯规则：路径派生、哈希指针、垃圾回收集合。

### 15.2 集成与 E2E

1. **零插件回归**：不创建第三方 iframe，原首屏和全部现有功能不受影响。
2. **编写**：新建随手记、预览、保存、热重启、刷新页面后源码仍在。
3. **安装**：合法包默认停用；非法 JSON、超大包、未知权限、不支持 API 均无副作用。
4. **运行**：启用后出现一个 widget；异常只标记该插件，不影响搜索和快捷方式。
5. **停用**：iframe、定时任务、宿主订阅和网络消失；迟到响应不更新 UI。
6. **更新**：连续点击只保留最后目标；权限增加要求重新授权；失败可回滚。
7. **卸载**：注册、授权和源码删除；保留/删除数据符合选择；旧 RPC 无效。
8. **跨标签页**：一个页面启停/卸载，另一个页面同步；设置与数据变化可观察。
9. **隔离**：沙箱中无 `chrome.*`，不能访问父页 DOM；宿主视图不执行插件 HTML。
10. **网络**：未声明、重定向到未授权来源、凭据、超大响应、超时均被阻断或降级。
11. **视觉**：两种主题、壁纸开关、透明度、320px、200% 缩放、键盘和减少动态。
12. **发布包**：固定沙箱运行器存在；OPFS 中的用户插件不会被打进 zip。

同步死循环只作为已明确的残余风险记录，不用一个会卡死测试浏览器的用例冒充已解决；Worker 模型实现后再增加硬终止测试。

## 16. 验收标准

- [ ] 无插件时，现有页面行为、首屏和视觉不变，现有测试通过。
- [ ] 普通扩展页 CSP 未加入 `unsafe-eval`；只有固定沙箱运行器能编译用户源码。
- [ ] 安装和导入本身不执行代码；启用、停用、更新、卸载均无需刷新宿主页面。
- [ ] 插件只能访问自己的 iframe、设置和显式授权能力，不能读取宿主或其它插件数据。
- [ ] 宿主具备不依赖插件自觉清理的实例移除路径，旧消息和旧写入无法影响新实例。
- [ ] 安装/更新/卸载不会因存储失败而虚假提示成功；中断后的暂存文件可清理。
- [ ] 多标签页行为确定，普通备份导入不会执行插件。
- [ ] 默认无网络，网络权限和 hosts 变化可见且需用户同意。
- [ ] 视觉符合语义令牌、槽位、响应式、键盘、对比度和减少动态规范。
- [ ] 文档明确 CPU/内存、同步死循环、作者身份、商店政策等剩余风险。

## 17. 主要取舍

| 取舍 | 收益 | 代价 |
|---|---|---|
| JSON 包而非 ZIP | 零依赖、易校验、易导出 | 手写多行源码不方便，需要简单打包脚本或内置编辑器 |
| 每插件一个 iframe | 隔离和销毁清晰，可直接写 DOM | 多实例有内存开销，需数量限制和延迟启动 |
| 单文件经典脚本而非 ESM | CSP 和运行时简单，依赖面小 | 不支持任意 npm 包或模块依赖 |
| 窄 RPC 而非宿主服务直通 | 非侵入、权限可审计、跨页可协调 | 新能力需要第一方显式开发和测试 |
| 本地导入而非在线市场 | 符合纯本地定位，降低远程代码风险 | 分发不便，不能自动更新 |
| V1 DOM 沙箱而非 Worker 声明式 UI | 插件编写直观、界面灵活 | 无法可靠终止同步死循环，硬资源隔离留待后续 |

## 18. 官方依据

以下资料用于约束实现，而不是把沙箱当作无限能力的 CSP 绕过：

- [Chrome：Content Security Policy / manifest](https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy) — 普通扩展页默认与最低 CSP、sandbox 默认 CSP。
- [Chrome：`sandbox` manifest](https://developer.chrome.com/docs/extensions/reference/manifest/sandbox) — opaque origin、无扩展 API、消息通信、禁止 `allow-same-origin`。
- [Chrome：Sandboxing eval](https://developer.chrome.com/docs/extensions/how-to/security/sandboxing-eval) — 官方沙箱执行字符串代码的示例。
- [Chrome：Remote Hosted Code 迁移](https://developer.chrome.com/docs/extensions/develop/migrate/remote-hosted-code) — 用户提供代码、User Scripts 与 sandbox 的适用边界。
- [Chrome：`chrome.userScripts`](https://developer.chrome.com/docs/extensions/reference/api/userScripts) — 普通网页用户脚本模型、权限和版本要求。
- [Chrome：权限声明](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions) — 最小权限与主机权限。
- [Chrome：`chrome.storage`](https://developer.chrome.com/docs/extensions/reference/api/storage) — 本地存储配额与生命周期。
- [MDN：`window.postMessage`](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage#security_concerns) — source/origin/schema 校验和 targetOrigin 注意事项。
- [Chrome Web Store：MV3 要求](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements) — 远程代码规则及沙箱例外的政策边界。
- [Chrome Web Store：用户数据政策 FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) — 数据披露、同意与安全传输。

---

**推荐最终落地范围：** 先完成「本地 JSON 包 + 内置编辑器 + 独立沙箱 widget + 私有存储 + 无网络」的闭环，再按实际需求开放网络代理和更多声明式能力。不要从在线市场、任意 DOM 注入或普通扩展页动态执行开始。
