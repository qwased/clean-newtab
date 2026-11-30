# 自定义插件开发指南（提案）

> 本文定义 **Clean Newtab Plugin API v1**。接口已经落地；字段、配额和生命周期以本文与 `plugin-model.js` 校验规则为准。
> 架构原因与实施顺序见 [总体方案](./README.md)，视觉要求见 [美术风格指南](./STYLE_GUIDE.md)。

## 1. 插件是什么

一个插件由 **静态清单、一个 JavaScript 入口、一份可选 CSS** 组成：

- 插件在新标签页打开后运行，页面关闭即结束；V1 不是后台常驻脚本。
- 每个插件拥有独立的沙箱 iframe 和根节点，不能访问宿主页面的 DOM、`Store`、`chrome.*` 或其它插件。
- 插件通过 `postMessage` RPC 使用显式授权的能力；网络、存储和导航都不是直接开放浏览器权限。
- 安装只写入文件和注册信息，**不会自动执行**。用户启用后才创建运行实例。
- 停用、更新和卸载不刷新宿主页面。

V1 只支持一个 `main.afterShortcuts` 页面小组件。命令、搜索提供器、后台任务、插件市场等能力不在首版范围内。

## 2. 源码目录

推荐的外部开发目录：

```text
quick-note/
├─ plugin.json       # 静态清单，不执行
├─ plugin.js         # 必需，注册 activate/deactivate
└─ style.css         # 可选，只影响自己的沙箱 iframe
```

也可以直接在插件管理器中新建并编辑这三个部分。首版编辑器使用原生文本框；外部编辑器仍然是更舒适的正式开发方式。

### 2.1 `plugin.json`

```json
{
  "id": "local.example.quick-note",
  "name": "随手记",
  "version": "1.0.0",
  "description": "在新标签页保存一段本地便签。",
  "author": "Local Developer",
  "apiVersion": 1,
  "permissions": ["storage"],
  "hosts": [],
  "contributes": {
    "widget": {
      "slot": "main.afterShortcuts",
      "size": "full"
    }
  },
  "settings": [
    {
      "key": "placeholder",
      "type": "string",
      "title": "占位提示",
      "default": "记录此刻的想法…",
      "maxLength": 80
    }
  ]
}
```

| 字段 | 规则 |
|---|---|
| `id` | 1–128 字符；推荐反向域名，如 `com.example.quick-note`；只含小写字母、数字、点和连字符；安装后不可修改 |
| `name` | 1–40 字符，管理器和 iframe 标题使用 |
| `version` | `major.minor.patch` 形式的语义化版本；不接受构建脚本或动态版本 |
| `description` | 0–200 字符，纯文本 |
| `author` | 0–80 字符，纯文本；只是声明，不是经过验证的身份 |
| `apiVersion` | 整数；V1 固定为 `1`，宿主不支持时拒绝启用 |
| `permissions` | 字符串数组；V1 识别 `storage`、`navigation`，未知项拒绝安装 |
| `hosts` | 网络来源模式数组；默认为空；只有声明并经用户同意的来源才能走宿主网络代理 |
| `contributes.widget` | V1 必需且最多一个；`slot` 只能是 `main.afterShortcuts`，`size` 为 `half` 或 `full` |
| `settings` | 可选的设置字段数组；由第一方管理器生成表单，插件只读 |

`id` 是数据归属和更新判断依据，**不是信任凭证**。相同 `id` 的导入包会被视为更新，必须由用户明确确认；不能仅凭相同作者名称自动覆盖。

### 2.2 设置字段

V1 支持 `boolean`、`string`、`number`、`select`：

```json
{
  "key": "mode",
  "type": "select",
  "title": "显示模式",
  "default": "compact",
  "options": [
    { "value": "compact", "label": "紧凑" },
    { "value": "full", "label": "完整" }
  ]
}
```

- `key` 在同一插件内唯一，匹配 `[a-z][a-z0-9-]*`。
- 宿主负责类型、范围、长度和选项校验，不执行清单中的任何表达式。
- 插件通过 `context.settings` 获得当前快照，通过 `context.onSettingsChange()` 订阅变化。
- 设置由管理器修改；插件不能用存储 API 绕过设置表单校验。

## 3. 第一个插件

### 3.1 `plugin.js`

```js
definePlugin({
  async activate(context) {
    const { root, signal, storage } = context;
    root.className = "quick-note";

    const title = document.createElement("h2");
    title.className = "quick-note__title";
    title.textContent = "随手记";

    const input = document.createElement("textarea");
    input.className = "input quick-note__input";
    input.placeholder = context.settings.placeholder;
    input.setAttribute("aria-label", "便签内容");
    input.value = await storage.get("text", "");

    const save = document.createElement("button");
    save.type = "button";
    save.className = "btn btn--primary";
    save.textContent = "保存";

    const status = document.createElement("span");
    status.className = "hint";
    status.setAttribute("role", "status");

    save.addEventListener("click", async () => {
      try {
        await storage.set("text", input.value);
        status.textContent = "已保存到本机";
      } catch (error) {
        if (!signal.aborted) status.textContent = error.message || "保存失败";
      }
    }, { signal });

    context.onSettingsChange((next) => {
      input.placeholder = next.placeholder;
    });

    context.onDispose(() => root.replaceChildren());
    if (signal.aborted) return;
    root.replaceChildren(title, input, save, status);
  },

  async deactivate() {
    // 可选：释放插件自己持有的资源。宿主最终仍会销毁整个 iframe。
  }
});
```

### 3.2 `style.css`

```css
.quick-note {
  display: grid;
  gap: 12px;
}

.quick-note__title {
  font-size: 14px;
  font-weight: 600;
}

.quick-note__input {
  min-height: 144px;
  height: auto;
  padding-block: 10px;
  font: inherit;
  color: inherit;
  resize: vertical;
}
```

注意：插件脚本是沙箱运行时调用的经典脚本，不是宿主 ES Module：

- 使用运行时提供的 `definePlugin({...})` 注册，且只能调用一次。
- 不写 `import` / `export`，不能从宿主文件导入服务。
- `activate()` 可以是异步函数；语法或运行错误会被报告给管理器。
- `document` 指向插件自己的沙箱文档，不是 `newtab.html`。
- 动态文本使用 `textContent`；不要把网络内容或用户输入拼进 `innerHTML`。

## 4. 可移植包格式

为了保留项目的零依赖、零构建特性，V1 使用 **`.cnp.json` JSON 包**，不直接引入 ZIP 解析库：

```json
{
  "format": "clean-newtab-plugin",
  "formatVersion": 1,
  "manifest": {
    "id": "local.example.quick-note",
    "name": "随手记",
    "version": "1.0.0",
    "description": "在新标签页保存一段本地便签。",
    "author": "Local Developer",
    "apiVersion": 1,
    "permissions": ["storage"],
    "hosts": [],
    "contributes": {
      "widget": { "slot": "main.afterShortcuts", "size": "full" }
    },
    "settings": []
  },
  "files": {
    "plugin.js": "definePlugin({ async activate(context) { /* 完整源码字符串 */ } });",
    "style.css": ".quick-note { display: grid; gap: 12px; }"
  }
}
```

- `format` 与 `formatVersion` 用于识别和向后兼容。
- `files` V1 只允许 `plugin.js` 与 `style.css` 两个键；路径遍历、任意 HTML、额外脚本和可执行文件一律拒绝。
- JSON 中的源码是普通字符串；解析包时不执行。
- 管理器可以导入、导出该文件。普通配置备份不包含插件源码。
- 项目提供无依赖的 `scripts/plugin-pack.mjs`，把上述源码目录转换成 `.cnp.json`，避免手工转义多行字符串；它不是运行时依赖，也不进入扩展发布包。运行 `npm run plugin:pack -- <源码目录> [输出文件]` 即可使用。

### 4.1 建议初始配额

以下是产品限制建议，不是浏览器保证值，实现时集中在 `plugin-model.js` 常量中：

| 项目 | 建议上限 |
|---|---:|
| 单个 `.cnp.json` 文件 | 512 KiB |
| `plugin.js` | 256 KiB |
| `style.css` | 64 KiB |
| 已安装插件 | 50 个 |
| 单插件设置 + 私有数据 | 64 KiB |
| 全部插件私有数据 | 2 MiB |
| 单次 RPC 消息 | 64 KiB |

超限要在执行源码前给出明确中文错误。内容哈希用于校验写入完整性和识别版本，**不代表签名、作者身份或安全审核**。

## 5. 插件上下文与 API

### 5.1 基础上下文

```ts
type PluginContext = {
  root: HTMLElement;                 // 沙箱 iframe 内的挂载根，不是宿主 DOM
  signal: AbortSignal;               // 停用、更新、卸载时中止
  manifest: PluginManifest;            // 完整静态清单的沙箱内副本
  environment: {
    theme: "auto" | "light" | "dark";
    opacity: number;
    hasWallpaper: boolean;
  };
  settings: Readonly<Record<string, unknown>>;
  storage?: PluginStorage;            // 声明 storage 权限后存在
  net?: PluginNetwork;                // 声明 hosts 后存在
  host: PluginHostApi;
  onDispose(callback: () => void | Promise<void>): () => void;
  onSettingsChange(callback: (next: Readonly<Record<string, unknown>>) => void): () => void;
  onEnvironmentChange(callback: (next: Environment) => void): () => void;
};
```

所有订阅函数返回取消函数，运行时还会在实例结束时统一清理。插件可以使用 `{ signal }` 注册 DOM 事件；宿主停止实例时先取消任务并调用清理，再销毁 iframe。

### 5.2 私有存储（`storage` 权限）

```ts
type PluginStorage = {
  get<T>(key: string, fallback: T): Promise<T>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  clear(): Promise<void>;
  onChange(callback: (change: {
    key: string;
    value: unknown;
    external: boolean;
    removed?: boolean;
    clear?: boolean;
  }) => void): () => void;
};
```

```js
await context.storage.set("text", "只保存在本机");
const text = await context.storage.get("text", "");
await context.storage.remove("text");
```

约束：

- 键为 1–64 字符的字符串；值必须可序列化为 JSON，不接受函数、DOM 节点、Promise、循环引用和原型污染键。
- 数据按插件 `id` 隔离，插件不能枚举其它插件或宿主存储键。
- 同一标签页内按插件串行写入；其它标签页的变化通过 `onChange({ external: true })` 推送。
- 多标签页并发写同一个键采用最后写入生效，不提供分布式事务。
- 插件实例被停用或卸载后，旧 `instanceId` 的写入请求全部拒绝。

### 5.3 环境、提示与导航

```js
const off = context.onEnvironmentChange(({ theme, opacity, hasWallpaper }) => {
  // 通常无需手工换色：运行时已经更新 data-theme、--glass 和 data-wallpaper。
});

await context.host.notify("已保存");       // 纯文本、限频；复用宿主 Toast
await context.host.openUrl("https://example.com"); // 需要 navigation 权限
```

- `notify(message)` 最长 200 字符，宿主截断、限频并处理最上层弹窗挂载。
- `openUrl(url)` 只接受 `http:` / `https:`，沿用宿主 URL 校验和新标签页工具；拒绝 `javascript:`、`data:`、`file:` 和 `chrome:`。
- 导航能力应限频；对导入插件可追加宿主确认，不允许插件反复弹出页面。
- V1 不开放宿主弹窗、右键菜单、拖拽排序和任意全局浮层 RPC。

### 5.4 网络代理（声明 `hosts`）

沙箱直接网络访问由 CSP 关闭，只能使用 `context.net.fetch()`：

```ts
type PluginNetwork = {
  fetch(url: string, options?: {
    method?: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string;
    responseType?: "text" | "json";
  }): Promise<{
    status: number;
    ok: boolean;
    headers: Record<string, string>;
    body: string | unknown;
  }>;
};
```

```js
// plugin.json: "hosts": ["https://api.example.com/*"]
const result = await context.net.fetch("https://api.example.com/today", {
  responseType: "json"
});
```

宿主代理必须：

1. 校验请求 URL；V1 拒绝自动重定向，避免请求被引导到未授权来源。
2. 使用 `credentials: "omit"`、`referrerPolicy: "no-referrer"` 和总超时。
3. 限制请求头白名单、请求体和响应体；用流式读取执行实际上限，不能只信 `Content-Length`。
4. 只返回约定字段，不把原始 `Response`、流或宿主凭据传给插件。
5. 在实例停止时中止请求，并按插件限频。

建议首版只允许 `https:`；`http:` 仅对本机开发地址开放。即使宿主当前声明了广泛 `host_permissions`，RPC 代理仍必须执行自己的来源白名单。

## 6. 生命周期与热更新

### 6.1 状态

持久状态与运行状态分开：

- **持久状态**：`enabled`、当前版本、已授权能力、设置、私有数据。
- **运行状态**：`idle → starting → running → stopping → idle`，以及 `error`；运行状态不写入 `chrome.storage`。

```text
安装（不执行） → installed / disabled
启用 → starting → running
停用 → stopping → idle
启动失败 → error → 用户重试或禁用
热更新 → 暂存新包 → 停旧实例 → 切换版本 → 启动新实例
卸载 → 先禁用并停止 → 撤销实例 → 删除注册与源码 → 按选择处理数据
```

每次激活生成新的随机 `instanceId`。每个插件的操作串行化，连续快速点击时只服从最新目标状态；旧实例迟到的响应不能修改新实例状态。

### 6.2 清理约定

- `activate()` 中通过 `context.onDispose()` 注册资源清理，可实现可选的 `deactivate()`。
- 停止时依次：标记实例失效、中止 `signal`、拒绝新 RPC、调用 `deactivate` 与清理回调、移除 iframe。
- 清理等待有短超时；无论插件是否正确实现 `deactivate`，宿主最终都移除自己的 iframe、引用和 RPC 记录。
- 不要只依赖插件自觉清理，也不要保留卸载插件的悬挂 Promise 回调。

### 6.3 更新与权限变化

- 新版先写入暂存目录并完成 schema、大小和哈希校验，再停止旧实例。
- 同 `id` 不同版本必须由用户选择「更新」，不能由导入动作静默替换。
- 新包增加 `permissions` 或 `hosts` 时，默认保持禁用，展示前后差异并重新授权。
- 至少保留一个旧版本直至新版通过完整性检查；新版激活失败时提供「回滚并重试」，不要让旧源码立即不可恢复。
- 私有数据由插件自行做向后兼容；V1 不执行清单声明的迁移脚本。

### 6.4 多标签页

每个新标签页运行自己的插件实例，注册表、设置和数据通过现有 `Store` 同步：

- 一个标签页启用/停用/卸载，其它标签页收到外部变化后执行同样的协调流程。
- 不把某个 iframe 当成跨标签页共享单例。
- V1 无后台定时任务；需要跨页面唯一执行者的能力必须以后由第一方宿主另行设计。

## 7. 安装、导出和卸载体验

### 安装

1. 用户选择本地 `.cnp.json`，读取前检查文件大小。
2. 只解析 JSON 和校验静态清单，显示名称、作者、版本、源码哈希、权限和网络来源。
3. 用户确认后先写 OPFS 暂存区，回读校验，再提交注册表；默认 `enabled: false`。
4. 用户查看源码后主动启用，运行时才创建 iframe。

### 新建与编辑

- 基本信息、权限、JavaScript、CSS 分区编辑；草稿和已安装版本分开。
- 「预览」使用临时实例和草稿数据命名空间；关闭预览即销毁。
- 不在每次按键时自动执行；用户点击「运行」或「应用并重启」才热更新。
- 保存失败时保留编辑器内容，不能关闭后丢稿。

### 导出

- 导出当前已安装版本的清单和源码为 `.cnp.json`。
- 私有数据默认不随源码包导出；后续如需数据导出，应使用单独文件和明确选择。
- 普通新标签页备份不包含可执行源码，导入配置不会自动安装或运行插件。

### 卸载

确认框明确提供两个选择：

- **卸载但保留数据**：删除源码、注册和授权；保留该 `id` 的私有数据。相同 `id` 重装时提示将恢复旧数据。
- **卸载并删除数据**：在上述操作后额外删除设置和私有数据，不可撤销。

停用只是停止运行，不删除源码、设置或数据。卸载后迟到的 RPC 一律无效，孤儿暂存目录在下次启动时清理。

## 8. 错误与调试

建议稳定错误码：

| 错误码 | 含义 |
|---|---|
| `PACKAGE_INVALID` | JSON、清单或文件结构无效 |
| `PACKAGE_TOO_LARGE` | 包、源码、样式或数据超限 |
| `API_UNSUPPORTED` | `apiVersion` 不兼容 |
| `PERMISSION_DENIED` | 未声明或未被授予能力 |
| `HOST_DENIED` | 请求来源不在授权列表 |
| `ACTIVATION_FAILED` | 编译、握手或 `activate()` 失败 |
| `INSTANCE_STOPPED` | 实例已停止，响应或写入被丢弃 |
| `STORAGE_FAILED` | 持久化失败 |
| `RATE_LIMITED` | RPC、提示、导航或网络过于频繁 |

管理器显示简洁中文原因，详细错误可展开复制；所有错误文本用 `textContent`。日志不得包含其它插件数据、完整隐私数据或宿主敏感对象。

## 9. 明确不支持与后续方向

### V1 不支持

- 在宿主页面使用 `eval` / `new Function`、Blob ES Module 或动态 `<script>`。
- 插件直接访问宿主 DOM、其它功能服务、`chrome.*` 或任意扩展存储。
- 远程商城、静默下载代码、自动更新和插件间任意调用。
- 后台常驻、定时唤醒、任意原生弹窗、任意工具栏注入。
- 任意 SVG/脚本图标、ZIP 包和第三方重型编辑器依赖。

### 后续候选

1. Worker 中的纯逻辑插件 + 声明式视图，以获得更可靠的 CPU 中止能力。
2. 声明式搜索提供器、命令和宿主弹窗桥接，而非直接暴露服务实例。
3. 经审核的插件索引与签名校验；这需要单独评估 Chrome Web Store 远程代码政策。
4. 可选 ZIP 包和本地资源，但必须增加可靠的 ZIP 解析、路径与资源校验。
