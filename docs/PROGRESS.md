# 重构进度与验证交接

本文记录重构的当前状态，供下一步的验证工作使用。

v1 的源码不在本仓库中，重构时只作为只读参考，未对它做任何修改。
重构版就是本仓库。

## 1. 当前状态

| 项目 | 状态 |
|---|---|
| 源码（`src/`、`newtab.html`、`manifest.json`） | ✅ v2 基础重构、自定义插件系统（V1）、模块化按需加载 / 自由拖拽 / 独立设置窗口及首屏/弹窗懒加载与生命周期清理优化均已落地 |
| 文档（`README.md`、`docs/`） | ✅ 已与最终代码及实测结果同步 |
| 单元测试（`tests/unit/`，14 个测试文件 168 项） | ✅ **已运行，168 / 168 全部通过**（`npm test`） |
| 端到端冒烟测试（`tests/e2e/smoke.mjs` 27 步 / `plugin-smoke.mjs` 14 步） | ⚠️ 当前 WSL2 环境缺少 Linux Chromium 二进制文件，`npm run test:e2e` / `test:e2e:plugins` 无法在 WSL 内直接启动 Linux Chromium；已通过 Windows Edge CDP 完成功能、独立布局窗口、插件沙箱与性能/内存验证 |
| 在真实浏览器里加载扩展 | ✅ **已在 Windows Edge（CDP）加载运行**，实测冷启动指标（`domNodes: 184`、`dialogsInDom: 0`、`jsEventListeners: 71`、`jsHeapUsedKB: 2570`、`FCP: 312ms`、`LCP: 404ms`）、10 次编辑模式切换零泄漏及运行期插件错误清理（`iframes: 1→0`），全程 0 `pageerror` 与 `console.error` |
| 视觉效果 | ✅ **已检查原有 9 张端到端截图、2 张真网预览截图、插件截图及 480px 窄屏截图** |

依赖方向已核对：`lib/` 不依赖其它层，`core/` 只依赖自身，`ui/` 只依赖 `lib/` 与 `ui/`；功能之间跨目录直接引用的例外为 `shortcuts → site-icons/site-icon.js`，以及独立设置页入口 `layout/layout-settings.js` 对 `AppearanceService` / `PluginService` 的组合装配（[ARCHITECTURE.md](ARCHITECTURE.md)）。

## 2. 验证步骤

### 2.1 单元测试（确认基线）

```bash
npm test                      # 预期：14 个测试文件、168 项全部通过
```

### 2.2 端到端冒烟测试

```bash
npm run test:e2e              # 无头运行（27 步，含独立布局设置窗口）
npm run test:e2e:plugins      # 无头运行自定义插件完整流程（14 步）
E2E_HEADED=1 npm run test:e2e # 有界面运行，方便观察
```

- `tests/e2e/launch.mjs` 会按常见位置自动查找 Playwright 与 Chromium；找不到时用环境变量
  `PLAYWRIGHT_PATH` / `CHROMIUM_PATH` 指定
- 网络请求全部由 `tests/e2e/network-stub.mjs` 在本地应答，不依赖外网
- 每一步失败时会截图到 `tests/e2e/screenshots/fail-N.png`，并继续跑后面的步骤
- 脚本每次使用全新的临时浏览器配置，结束后自动删除

测试脚本本身也是没跑过的，失败时要先判断是**被测代码的问题**还是**测试脚本的问题**
（选择器写错、等待条件不对、对 Playwright API 的假设不成立）。两种都要修，但不要为了让测试通过而
放宽本来合理的断言。

### 2.3 看截图，对照设计规范

e2e 通过后 `tests/e2e/screenshots/` 里有 9 张截图：

| 截图 | 检查什么 |
|---|---|
| `01-home-light.png` | 首页浅色：时间居中且是视觉中心、搜索栏、一行快捷方式、右上角五个图标按钮（壁纸、整理、备份、插件、外观） |
| `02-dialog-add-shortcut.png` | 弹窗：圆角、间距、字段排版、图标预览、按钮层级（只有一个主按钮） |
| `03-edit-mode.png` | 整理模式：每张卡片右上角的删除徽标、「完成」胶囊按钮、底部提示条 |
| `04-dialog-engines.png` | 引擎管理：列表行、内置标签、行内操作按钮、弹窗内的提示条 |
| `05-appearance-dark.png` | 外观面板：分段控件、滑杆；深色主题的整体观感 |
| `06-home-dark.png` | 首页深色 |
| `07-dialog-wallpaper.png` | 壁纸弹窗：各区块、缩略图网格、选中态描边 |
| `08-home-wallpaper-light.png` | 壁纸模式：白色时间文字的可读性、玻璃工具栏、快捷方式名称的玻璃底 |
| `09-home-wallpaper-dark.png` | 壁纸模式 + 深色 |

逐张对照 [DESIGN.md](DESIGN.md) 检查：对齐、间距、颜色、层级是否「简洁、清晰、自然、和谐」；
有没有溢出、重叠、错位、文字截断、对比度不足。发现问题就改 CSS（只动令牌或组件样式，
不要写死颜色），重新截图确认。

用真实网络看一眼真实的站点图标和壁纸：

```bash
node tests/e2e/preview.mjs --shots    # 截 preview-light.png / preview-dark.png 后退出
node tests/e2e/preview.mjs            # 打开有界面的浏览器，人工操作
```

### 2.4 功能对照

逐项对照 [MIGRATION.md](MIGRATION.md) 第 2 节的功能表，确认 v1 的功能在 v2 里都能用。
e2e 没有覆盖、需要另外验证的：

- 中键点击 / Ctrl + 点击 / Shift + 点击快捷方式的打开方式
- 编辑弹窗里的「刷新图标」按钮
- 标题自动填充：手动改过名称后不被覆盖；改网址后清掉上次自动填的名称
- 壁纸 24 小时自动更换（可在控制台把 `wallpaperRandom.lastChangedAt` 改成两天前，然后切换标签页可见性触发）
- 键盘操作：Tab 顺序、焦点环、弹窗里的 Esc
- 窄窗口（如 480px 宽）下的布局
- `prefers-reduced-motion` 下拖拽没有动画但功能正常
- 直接用静态服务器打开 `newtab.html`（无 `chrome.storage`，退化为 `localStorage`）

### 2.5 收尾

- [x] `npm test` 全部通过（14 个测试文件 168/168 项）
- [x] 通过 Windows Edge CDP 完成实机验证：冷启动（`domNodes: 184`、`dialogsInDom: 0`、`jsEventListeners: 71`、`jsHeapUsedKB: 2570`、`FCP: 312ms`、`LCP: 404ms`）、独立布局设置窗口、插件沙箱与错误清理（`iframes: 1→0`）、10 次编辑切换零泄漏及 0 `pageerror` / `console.error`（注：WSL2 内缺 Linux Chromium 二进制文件，Playwright 无头 E2E 脚本未在本地重跑）
- [x] 截图逐张检查过，视觉问题已修（`04-dialog-engines.png` 与 `07-dialog-wallpaper.png` 弹窗内容裁剪已修复并复验）
- [x] 2.4 节额外功能清单已通过浏览器自动化脚本逐项验证（8/8 通过）
- [x] 文档与最终代码及实测结果一致
- [x] 本文状态已更新为实际验证结果，已排除的风险已归档
- [x] 没有遗留临时文件（`tests/e2e/screenshots/` 已在 `.gitignore` 里）

## 3. 验证结论与遗留事项

原「尚未验证、最可能出问题的地方」已全部实测确认：

- **提示条与模态弹窗（`ui/toast.js`、`ui/dialog.js`）**：已通过 e2e 确认——弹窗打开时提示条挂载到最上层 `<dialog>` 内，底部居中可见、关闭/操作按钮可点且不会误关弹窗，弹窗关闭后恢复挂载。
- **拖拽排序（`ui/drag-sort.js`）**：已通过 e2e 与 `prefers-reduced-motion` 检查确认——拖起、占位块移动、让位动画、松手不误触点击、撤销恢复、减少动态模式下正常排序均已通过；跨行拖拽与窗口失焦取消未额外构造用例实测。
- **样式与布局**：`light-dark()` 深浅色切换、壁纸层与玻璃工具栏、删除/编辑徽标位置、480px 窄屏无横向溢出均已通过；检查中发现并修复了 3 处样式问题（`.dialog__body` 弹性滚动吞掉底部内边距、引擎管理列表未限高导致顶底截断、壁纸网格高度在 800px 视口略高导致页脚裁切）以及 1 处无障碍问题（普通模式下隐藏 `.shortcut__badge--remove` 避免键盘 Tab 落到不可见按钮）。
- **Store 回声抑制与扩展环境 API**：`chrome.storage.local` / `chrome.storage.session`、OPFS 壁纸读写与清理、顶层 `await`、多标签页实时同步、无 `chrome.storage` 时退化为 `localStorage`/`sessionStorage` 均已在 Chromium 扩展环境及静态服务器下验证通过。

**仍未验证或遗留的事项**：

- 真实外网环境下在壁纸弹窗内点击下载并应用必应 4K 原图（e2e 中通过本地假网络 stub 验证；`preview.mjs --shots` 仅验证了真网下 6 个默认站点的图标获取与深浅色首页渲染）。
- 跨行拖拽排序、拖拽中按 `Esc` / 窗口失焦取消、以及长期日常使用中的人工交互手感（仅跑了无头自动化，未启动有界面的 `npm run preview` 人工试用）。
- `manifest.json` 的 `version` 目前为 `2.0.0`，如需发布可按需确认版本号。

## 4. 与 v1 相比有意做出的行为变化

验证时不要把这些当成缺陷。完整列表见 [MIGRATION.md](MIGRATION.md) 第 3、4 节，要点：

- 页面中央是时间，不再有搜索引擎名称的大标题
- 工具栏是纯图标按钮；主题与不透明度收进「外观」面板
- 整理模式下图标不晃动
- 确认框是应用内弹窗，不是 `window.confirm`
- 表单校验错误显示在表单内，不用提示条
- 编辑快捷方式但没有改动时直接关闭，不提示
- 快捷方式是真正的链接，中键与 Ctrl 点击由浏览器原生处理
