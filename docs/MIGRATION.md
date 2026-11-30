# 从 v1 迁移到 v2

v2 是本仓库（一个独立的扩展目录），与 v1 并存，不修改 v1 的任何文件。

## 1. 迁移数据

两个版本是两个不同的扩展（扩展 ID 不同），浏览器为它们分配的存储互相隔离，
所以需要手动搬一次数据：

1. 在 **v1** 的新标签页：右上角「备份」→「导出配置」，得到 `newtab-backup-日期.json`
2. 在 `chrome://extensions/` 停用 v1，加载 v2
3. 在 **v2** 的新标签页：右上角「备份」→「导入配置」，选择刚才的文件

| 数据 | 是否随备份迁移 |
|---|---|
| 快捷方式及其顺序 | ✅ |
| 自定义搜索引擎、引擎顺序、被删除的内置引擎 | ✅ |
| 默认搜索引擎、最后使用的引擎 | ✅ |
| 主题、界面不透明度 | ✅ |
| 随机壁纸的年份范围、自动更换开关 | ✅ |
| 当前壁纸 | ❌ 在壁纸面板里重新选一张 |
| 站点图标缓存 | ❌ 首次显示时自动重新获取 |
| 已下载的壁纸文件 | ❌ 留在 v1 的私有存储里，卸载 v1 时一并删除 |

备份文件格式两个版本完全相同，v2 导出的文件也能导回 v1。

## 2. 功能对照

所有 v1 的功能在 v2 中都保留。

| 功能 | v1 | v2 |
|---|---|---|
| 多引擎搜索、网址直达 | ✅ | ✅ |
| 自定义引擎 / 排序 / 删除 / 恢复内置 | ✅ | ✅ |
| 默认引擎 + 会话内保持手动选择 | ✅ | ✅ |
| 快捷方式增删改、拖拽排序 | ✅ | ✅ |
| 撤销：删除（整批）、修改、排序 | ✅ | ✅ |
| 中键 / Ctrl / Shift 点击、右键菜单 | ✅ | ✅ |
| 自动获取网页标题 | ✅ | ✅ |
| 站点图标本地缓存、手动刷新 | ✅ | ✅ |
| 必应壁纸浏览、随机、24 小时轮换、缓存清理 | ✅ | ✅ |
| 深浅色主题、不透明度调节 | ✅ | ✅ |
| 备份 / 导入 / 恢复默认 | ✅ | ✅ |
| 多标签页同步 | ✅ | ✅ |
| 自定义插件系统（沙箱运行、编辑器、导入/导出） | — | ✅ |
| 模块显隐、尺寸/样式定制、自由拖拽与独立布局设置窗口 | — | ✅ |

## 3. 界面与交互上的变化

| 位置 | v1 | v2 | 原因 |
|---|---|---|---|
| 页面中央 | 搜索引擎名称的大标题（如 “Bing”） | 时间与日期 | 时间比引擎名更值得占据视觉中心；引擎由搜索栏左侧图标表达 |
| 时钟位置 | 左上角小字 | 页面中央大字 | 同上 |
| 工具栏 | 带文字的胶囊按钮 | 纯图标按钮（悬停有提示） | 减少常驻的视觉噪音 |
| 主题切换 | 点一下按钮在三种模式间循环 | 「外观」面板里三选一 | 循环切换看不出当前是哪种、下一种是什么 |
| 不透明度 | 工具栏上可展开的滑杆 | 收进「外观」面板 | 与主题同属外观设置 |
| 整理模式 | 图标晃动 | 不晃动，只显示删除徽标 | 晃动干扰阅读与拖拽落点判断 |
| 悬停编辑 | 悬停图标出现编辑徽标 | 相同 | — |
| 确认框 | 浏览器原生 `confirm()` | 应用内确认弹窗 | 风格统一；原生确认框会阻塞整个页面 |
| 强调色 | 靛紫色 + 渐变 | 鼠尾草绿，纯色 | 见 [DESIGN.md](DESIGN.md) |
| 首字徽章 | 7 组彩色渐变 | 8 个低饱和纯色 | 同上 |
| 表单校验失败 | 底部提示条 | 表单内就地显示错误 | 错误信息应该出现在出错的地方 |
| 浏览器要求 | 无明确要求 | Chrome / Edge 123+ | 使用了 `light-dark()` 与 Popover API |

## 4. 行为细节上的变化

| 项目 | v1 | v2 |
|---|---|---|
| 首屏主题 | 读完存储后才套用，深色用户每次会闪一帧浅色 | `boot.js` 在首帧前同步套用 |
| 时钟刷新 | 每秒一次 | 默认对齐到整分钟一次（支持在布局设置中开启秒数显示，开启后按整秒刷新） |
| 提示条与弹窗 | 弹窗打开时提示条被遮罩盖住且无法点击 | 提示条自动挂到最上层弹窗里，始终可见可点 |
| 点遮罩关闭弹窗 | 在弹窗内按下、拖到遮罩松手也会关闭 | 按下和松手都在遮罩上才关闭 |
| 快捷方式卡片 | `div` + 手写的点击 / 中键 / 键盘处理 | 真正的 `<a href>`，中键、Ctrl 点击、状态栏预览都由浏览器原生处理 |
| 图标 / 壁纸下载超时 | 只覆盖建立连接阶段 | 覆盖「请求 + 读取响应体」全过程 |
| 导入备份 | 边校验边写入 | 先全部校验再写入 |
| 重新渲染快捷方式 | 整个网格清空重建 | 按 id 复用节点，只更新变化的卡片 |

## 5. 代码层面的对应关系

给熟悉 v1 代码的人查找「原来那段逻辑现在在哪」。

| v1（`newtab.js` 中的位置） | v2 |
|---|---|
| `SEARCH_ENGINES` | `src/features/search/builtin-engines.js` |
| `normalizeEngineName` … `buildEngineMap` | `src/features/search/engine-model.js` |
| `NewTabApp` 的引擎相关方法（`applyEngine` `handleAddCustomEngine` …） | `engine-service.js`（状态）、`search-bar.js` 与 `engine-manager-dialog.js`（界面） |
| `isLocalHostname` `normalizeUrl` `isValidHttpUrl` `extractDomain` | `src/lib/url.js` |
| `clampText` `hashText` `formatBytes` | `src/lib/text.js` |
| `sanitizeIconCache` `sniffImageMime` `guessFaviconUrls` | `src/features/site-icons/icon-model.js` |
| `requestShortcutIcon` `fetchAndCacheIcon` `imageBlobToDataUrl` | `src/features/site-icons/icon-service.js` |
| `decodeHtmlBytes` `readHtmlSnippet` `extractHtmlTitle` `fetchSiteTitle` | `src/features/shortcuts/page-title.js` |
| `maybeAutoTitle` `runAutoTitle` `cancelAutoTitle` | `src/features/shortcuts/title-autofill.js` |
| `storage` `sessionStore` | `src/core/storage.js` |
| `loadData` `watchStorageChanges` `save*` | `src/core/store.js` + 各服务的 `define` / `onExternalChange` |
| `sanitizeShortcuts` `removeShortcut` `undoDeletions` | `src/features/shortcuts/shortcut-model.js`、`shortcut-service.js` |
| `deleteShortcut` 的批量撤销 | `src/features/shortcuts/shortcut-remover.js` |
| `renderShortcuts` `createShortcutCard` `toggleEditMode` | `src/features/shortcuts/shortcut-grid.js` |
| `handleShortcutPointer*` `startShortcutDrag` … `finishShortcutDrag` | `src/ui/drag-sort.js` |
| `openAddDialog` `openEditDialog` `handleSaveShortcut` 图标预览 | `src/features/shortcuts/shortcut-dialog.js` |
| `parseBingWallpaperMarkdown` `sanitizeWallpaper*` `pickRandomWallpaperEntry` | `src/features/wallpaper/wallpaper-model.js` |
| `wallpaperFileStore` | `src/features/wallpaper/wallpaper-files.js` |
| `loadWallpaperIndex` | `src/features/wallpaper/wallpaper-index.js` |
| `handleWallpaperPick` `randomizeWallpaper` `checkWallpaperRotation` | `src/features/wallpaper/wallpaper-service.js` |
| `renderWallpaperGrid` `createWallpaperCard` 等 | `src/features/wallpaper/wallpaper-dialog.js` |
| `applyTheme` `applyGlassOpacity` | `src/features/appearance/appearance-service.js` |
| `handleExportBackup` `handleImportBackup` `handleResetDefaults` | `src/features/backup/backup-service.js`、`backup-dialog.js` |
| `showToast` `hideToast` | `src/ui/toast.js` |
| `openContextMenu` | `src/ui/context-menu.js` |
| `startClock` | `src/features/clock/clock.js` |
| `cacheDom` `bindEvents`（300 行的集中绑定） | 各视图自己的 `#bind()`；`main.js` 只做接线 |
