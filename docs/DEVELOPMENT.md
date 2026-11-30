# 开发指南

## 1. 环境

- 扩展本身：零依赖、无需构建。Chrome / Edge 123+
- 单元测试：Node 20+（使用内置的 `node:test`，不需要 `npm install`）
- 端到端测试（可选）：本机任意位置安装了 Playwright 及其 Chromium

## 2. 运行与调试

### 作为扩展加载（推荐）

1. `chrome://extensions/` → 打开「开发者模式」→「加载已解压的扩展程序」→ 选择本目录
2. 改完代码：在扩展卡片上点刷新 ↻，再新开一个标签页
3. 在新标签页上按 F12 即可调试；控制台里 `chrome.storage.local.get(null, console.log)` 可查看全部存储

### 直接打开 html（只调界面）

用浏览器打开 `newtab.html`（`file://`）也能运行：

- 存储自动退化为 `localStorage` / `sessionStorage`（键名前缀 `newtab:`）
- ES Modules 在 `file://` 下会被 Chrome 的同源策略拦截，需要起一个静态服务器：
  ```bash
  npx serve .        # 或 python -m http.server 8000
  ```
- 没有主机权限，跨域请求（标题、图标、壁纸）会失败 —— 这是预期行为，对应的降级路径正好可以测试

### 清空数据

```js
// 在新标签页的控制台执行
await chrome.storage.local.clear();
await chrome.storage.session.clear();
localStorage.clear();
```

## 3. 测试

```bash
npm test
```

单元测试覆盖全部 `*-model.js`、`lib/`、`core/store.js` 与 `backup-service.js` ——
这些文件不依赖 DOM 与 chrome API，是业务规则所在。

| 测试文件 | 覆盖 |
|---|---|
| `tests/unit/url.test.js` | 网址规范化、校验、直达判断 |
| `tests/unit/text.test.js` | 截断、首字、哈希、字节格式化 |
| `tests/unit/store.test.js` | 清洗、默认值、外部变更、回声抑制、合并 |
| `tests/unit/engine-model.test.js` | 引擎清洗、排序、校验、搜索地址、启动引擎选择 |
| `tests/unit/shortcut-model.test.js` | 快捷方式清洗、表单校验、撤销回插、重排 |
| `tests/unit/icon-model.test.js` | 图标缓存清洗、合并、淘汰、MIME 嗅探 |
| `tests/unit/wallpaper-model.test.js` | 索引解析、年份筛选、随机挑选、设置清洗 |
| `tests/unit/layout-model.test.js` | 布局模块列表、插件 ID、位置夹取、尺寸边界、隐藏模块提取 |
| `tests/unit/layout-service.test.js` | 布局持久化、尺寸预览与清理、插件定位、首帧提示、备份兼容 |
| `tests/unit/backup-service.test.js` | 导出汇总、导入校验、参与者调度 |
| `tests/unit/plugin-model.test.js` / `plugin-protocol.test.js` | 插件包、权限、设置、配额、JSON 安全与消息边界 |
| `tests/unit/plugin-service.test.js` / `plugin-broker.test.js` | 安装更新卸载、数据同步、能力授权、网络与限频 |

`tests/unit/helpers.js` 里有测试用的替身：`FakeArea`（内存里的假存储区，可模拟「其它标签页写入」）。

### 端到端冒烟测试

```bash
npm run test:e2e                 # 无头运行原有功能回归
npm run test:e2e:plugins         # 无头运行自定义插件完整流程
E2E_HEADED=1 npm run test:e2e    # 有界面运行原有功能，方便观察
```

需要本机装有 Playwright 及其 Chromium。脚本按常见位置自动查找，找不到时用环境变量指定：

| 环境变量 | 作用 |
|---|---|
| `PLAYWRIGHT_PATH` | `playwright` 包所在目录 |
| `CHROMIUM_PATH` | Chromium 可执行文件（默认用 Playwright 自带的） |
| `E2E_HEADED` | 设为任意值则显示浏览器窗口 |
| `E2E_WALLPAPER` | 用这张图片充当壁纸（默认是一张生成的渐变图） |

| 文件 | 内容 |
|---|---|
| `tests/e2e/launch.mjs` | 找到 Playwright、用临时配置启动 Chromium 并加载本扩展、查出扩展 ID |
| `tests/e2e/network-stub.mjs` | 假网络：壁纸索引、壁纸图片、站点图标、网页标题都在本地应答，测试不依赖外网 |
| `tests/e2e/smoke.mjs` | 冒烟测试（27 步，共用一个页面按顺序执行） |
| `tests/e2e/plugin-smoke.mjs` | 自定义插件：预览、安装、沙箱隔离、存储、设置、热更新、导出、跨页同步、错误与卸载（14 步） |
| `tests/e2e/preview.mjs` | 用真实网络打开扩展供人工检查：`npm run preview`；加 `-- --shots` 只截图、`-- --dark` 深色 |

冒烟测试覆盖：首屏、图标缓存、引擎切换与管理、搜索与网址直达、快捷方式的添加 / 编辑 / 删除 / 撤销 / 拖拽排序、
右键菜单、外观、备份导出 / 导入 / 恢复默认、模块与布局设置（独立弹出窗口与跨窗口实时同步）、壁纸浏览 / 随机 / 自动更换 / 清理、多标签页同步，
并断言全程没有未捕获异常。过程中的截图（浅色、深色、各弹窗、壁纸模式及插件截图）保存在 `tests/e2e/screenshots/`。

写新测试的原则：**规则放进 model 用单元测试覆盖；e2e 只验证「线接对了」**。

## 4. 代码约定

### 文件与命名

- 文件名 `kebab-case.js`；类 `PascalCase`；函数与变量 `camelCase`；常量 `UPPER_SNAKE`
- 一个文件一个主要导出；文件名即主要导出的名字（`engine-service.js` → `EngineService`）
- 角色后缀：`-model`（纯函数）、`-service`（状态）、`-dialog` / `-bar` / `-grid` / `-popover` / `-layer`（视图）

### JavaScript

- 原生 ES Modules，`import` 路径带 `.js` 后缀
- 类的内部状态与方法用 `#私有字段`；公开 API 尽量小
- 依赖通过构造函数注入，签名统一为 `constructor(root?, { 依赖... })`
- 注释写「为什么」，不写「做了什么」；公开方法写一行 JSDoc
- 不吞异常：要么处理并给出降级，要么让它冒出来。`catch` 里必须有注释说明为什么可以忽略
- 用户可见文案用中文，直接写在使用处

### DOM

- 创建元素用 `h(tag, props, ...children)`
- 静态结构可以用模板字符串 + `innerHTML`，但其中**不得出现任何变量数据**
  （常量、枚举值的插值除外）；动态数据在之后用 `textContent` 填入
- 模板里需要引用的元素标 `data-ref="名字"`，用 `collectRefs(root)` 一次取出
- 图标在模板里写 `<i data-icon="名字" data-size="16"></i>`，由 `hydrateIcons(root)` 替换
- 列表用事件委托（在容器上监听 + `closest("[data-action]")`），不给每一项单独绑监听
- 显示 / 隐藏用 `hidden` 属性，不写 `style.display`

### CSS

- 只引用 `tokens.css` 里的令牌，不出现裸的颜色值、圆角值、时长
- 类名采用 BEM：`.block`、`.block__element`、`.block--modifier`；状态类 `.is-xxx`
- 样式按层组织（`@layer tokens, base, components, features`），后面的层覆盖前面的层，
  不需要靠提高选择器优先级来「打架」
- 功能独有的样式放在功能目录里（如 `features/search/search.css`），
  两个以上功能共用的样式放 `styles/`
- 深浅色差异只能通过令牌表达；组件样式里不应出现 `[data-theme=...]` 选择器

## 5. 常见任务

### 编写一个自定义插件

- 在右上角「自定义插件 → 新建插件」中编辑清单、JavaScript 和 CSS；点击「预览」才会执行草稿。
- 或使用外部编辑器维护 `plugin.json`、`plugin.js`、`style.css`，再运行：
  ```bash
  npm run plugin:pack -- path/to/quick-note
  ```
  把生成的 `.cnp.json` 导入管理器。输出文件已存在时脚本会停止，不会静默覆盖。
- API、设置字段和完整示例见 [plugin-system/DEVELOPMENT.md](plugin-system/DEVELOPMENT.md)，视觉要求见 [plugin-system/STYLE_GUIDE.md](plugin-system/STYLE_GUIDE.md)。
- 普通配置备份不包含插件源码；请在管理器中单独导出插件包。

### 加一个内置搜索引擎

编辑 `src/features/search/builtin-engines.js`，在 `BUILTIN_ENGINES` 数组里加一项：

```js
{
  id: "duckduckgo",                       // 发布后不要再改
  name: "DuckDuckGo",
  searchUrl: "https://duckduckgo.com/?q=",
  icon: '<svg viewBox="0 0 24 24" width="20" height="20">…</svg>'
}
```

老用户升级后，新引擎会自动出现在他们列表的末尾（`sanitizeEnginePrefs` 负责补齐）。

### 加一个界面图标

在 `src/ui/icons.js` 的 `PATHS` 里加一项（24×24 视口，只写路径，描边样式由 CSS 统一控制），
然后 `icon("名字")` 或 `<i data-icon="名字"></i>`。

### 改颜色 / 加一套配色

只改 `src/styles/tokens.css`。每个颜色令牌是 `light-dark(浅色值, 深色值)`。
规范见 [DESIGN.md](DESIGN.md)，改完请同步更新那里的表格。

### 加一个要持久化的设置

以「是否显示日期」为例：

1. 在拥有它的服务构造函数里声明：
   ```js
   store.define("showDate", { fallback: true, sanitize: (v) => v !== false });
   store.onExternalChange("showDate", () => this.emit("change"));
   ```
2. 服务提供 getter 与 setter（setter 里 `store.set` 后 `emit("change")`）
3. 视图订阅 `change` 并渲染
4. 要进备份的话，在该服务的 `exportData` / `importData` / `reset` 里加上这个字段
5. 在 [DATA.md](DATA.md) 的表格里登记

### 加一个新功能模块

以「每日一言」为例：

1. 新建 `src/features/quote/`：
   - `quote-model.js`：纯函数（解析、清洗）
   - `quote-service.js`：`class QuoteService extends Emitter`，构造函数接收 `store`
   - `quote-view.js`：视图，构造函数接收 `(root, { quotes })`
   - `quote.css`：样式，并在 `src/styles/index.css` 里加一行 `@import`
2. 需要页面上的固定位置时，在 `newtab.html` 加一个容器元素
3. 在 `src/main.js` 接线：创建服务（`store.load()` 之前）、创建视图（之后）
4. 要参与备份：实现 `exportData / importData / reset`，加进 `BackupService` 的参与者数组
5. 给 `quote-model.js` 写单元测试
6. 在 [ARCHITECTURE.md](ARCHITECTURE.md) 的模块清单里登记

全程不需要修改任何其它功能目录。

### 加一个弹窗

```js
import { Dialog } from "../../ui/dialog.js";

const TEMPLATE = `
  <p class="hint">静态说明文字</p>
  <div class="field">
    <label class="field__label" for="x-name">名称</label>
    <input class="input" id="x-name" data-ref="nameInput" type="text">
  </div>
  <div class="dialog__actions">
    <button type="button" class="btn btn--ghost" data-ref="cancelBtn">取消</button>
    <button type="button" class="btn btn--primary" data-ref="saveBtn">保存</button>
  </div>`;

export class XDialog {
  #dialog = new Dialog({ title: "标题", content: TEMPLATE });

  constructor({ service, toast }) {
    const { cancelBtn, saveBtn } = this.#dialog.refs;
    cancelBtn.addEventListener("click", () => this.#dialog.close());
    saveBtn.addEventListener("click", () => { /* ... */ });
  }

  open() { this.#dialog.open(); }
}
```

需要用户二次确认时：

```js
import { confirmDialog } from "../../ui/confirm.js";

const ok = await confirmDialog({
  title: "清理旧壁纸",
  message: "确定清理 12 张旧壁纸吗？",
  confirmLabel: "清理",
  danger: true
});
```

### 给操作加「撤销」

```js
toast.show("已修改快捷方式", {
  duration: 10000,
  action: { label: "撤销", run: () => shortcuts.update(id, previous) }
});
```

## 6. 发布前检查

- [ ] `npm test` 全部通过
- [ ] 以扩展方式加载，新标签页控制台无报错
- [ ] 浅色、深色、有壁纸三种状态下各看一遍
- [ ] 开两个新标签页，在一个里改动，另一个同步更新
- [ ] 导出备份 → 恢复默认 → 导入备份，数据完整还原
- [ ] `manifest.json` 与 `package.json` 的 `version` 一致且已更新
- [ ] `npm run package` 生成的 `dist/*.zip` 解压后能正常加载（验证的是要发布的那份包，不是工作目录）
- [ ] 改动涉及的文档已同步
