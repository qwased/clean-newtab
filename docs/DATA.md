# 数据说明

存储键与 v1 完全一致，备份文件因此可以在两个版本之间互相导入。

## 1. 持久存储（`chrome.storage.local`）

由 `Store` 管理。每个键只属于一个服务，读入时都会经过该服务的清洗函数。

| 键 | 所属服务 | 类型 | 默认值 | 说明 |
|---|---|---|---|---|
| `shortcuts` | `ShortcutService` | `Shortcut[]` | 6 个预设站点 | 快捷方式，数组顺序即展示顺序 |
| `searchEngine` | `EngineService` | `string` | `""` | 最后一次使用的引擎 id |
| `defaultEngine` | `EngineService` | `string` | `""` | 用户指定的默认引擎 id；空串表示不指定 |
| `customEngines` | `EngineService` | `CustomEngine[]` | `[]` | 自定义搜索引擎 |
| `enginePrefs` | `EngineService` | `EnginePrefs` | `{ order: [], removed: [] }` | 引擎顺序与被删除的内置引擎 |
| `theme` | `AppearanceService` | `"auto" \| "light" \| "dark"` | `"auto"` | 主题 |
| `glassOpacity` | `AppearanceService` | `number` | `70` | 界面不透明度百分比，20–80 |
| `layout` | `LayoutService` | `LayoutState` | 见下 | 内置模块开关/尺寸/样式/位置与插件自由定位 |
| `wallpaper` | `WallpaperService` | `WallpaperRecord \| null` | `null` | 当前壁纸的元数据 |
| `wallpaperRandom` | `WallpaperService` | `WallpaperRandom` | 见下 | 随机范围与自动轮换设置 |
| `iconCache` | `IconService` | `{ [origin]: IconEntry }` | `{}` | 站点图标缓存 |
| `wallpaperIndexCache` | `WallpaperIndex`（`readRaw`） | `{ fetchedAt, entries }` | 无 | 壁纸索引缓存，体积大，按需读取，不进内存、不同步 |
| `pluginRegistry` | `PluginService` | `PluginRecord[]` | `[]` | 自定义插件清单、内容哈希、启用目标与授权，不含源码和运行状态 |
| `pluginSettings` | `PluginService` | `{ [pluginId]: object }` | `{}` | 按清单校验的插件设置 |
| `pluginData` | `PluginService` | `{ [pluginId]: object }` | `{}` | 插件经受限 RPC 写入的私有 JSON 数据 |
| `pluginPrefs` | `PluginService` | `{ enabled: boolean }` | `{ enabled: true }` | 是否全局暂停所有自定义插件 |

### 数据结构

```ts
type Shortcut = {
  id: string;        // 唯一；重复或缺失时清洗函数会重新生成
  name: string;      // 1–200 字符（输入框限制 25）
  url: string;       // 带协议头的 http(s) 地址
};

type CustomEngine = {
  id: string;        // "custom:" 前缀 + 时间戳
  name: string;      // 1–24 字符，自定义引擎之间不重名
  searchUrl: string; // http(s)；关键词拼在末尾，或替换 %s / {query}
};

type EnginePrefs = {
  order: string[];   // 可见引擎的 id，按展示顺序
  removed: string[]; // 被用户删除的内置引擎 id
};

type WallpaperRecord = {
  id: string;        // 必应图片 id，如 "OHR.Xxx_ZH-CN123_UHD.jpg"
  date: string;      // "YYYY-MM-DD"，由 file 推导
  title: string;
  file: string;      // OPFS 里的文件名 "bing-YYYY-MM-DD.jpg"
  savedAt: number;   // 毫秒时间戳
};

type WallpaperRandom = {
  enabled: boolean;      // 是否每 24 小时自动更换
  startYear: string;     // "YYYY" 或 ""（不限）
  endYear: string;       // "YYYY" 或 ""（不限）
  lastChangedAt: number; // 上次更换壁纸的时间戳；0 表示从未
};

type IconEntry =
  | { status: "ok"; dataUrl: string; sourceUrl: string; fetchedAt: number }
  | { status: "failed"; fetchedAt: number };

type WallpaperIndexEntry = {
  id: string; date: string; title: string; year: string; month: string;
};

type PositionConfig = {
  mode: "flow" | "free";
  xPct: number; // -48 ~ 48（相对视口中心水平偏移 vw 百分比，保留 2 位小数）
  yPct: number; // -45 ~ 45（相对视口中心垂直偏移 vh 百分比，保留 2 位小数）
};

type LayoutState = {
  version: 1;
  modules: {
    clock: {
      enabled: boolean;
      size: { scale: number }; // 50–150（%）
      style: { showDate: boolean; showSeconds: boolean; surface: "none" | "glass" | "solid"; align: "center" | "left" | "right"; radius: "sm" | "md" | "lg" };
      position: PositionConfig;
    };
    search: {
      enabled: boolean;
      size: { widthPct: number; height: number }; // widthPct: 40–150（%），height: 40–68（px）
      style: { surface: "glass" | "solid"; radius: "sm" | "md" | "lg" | "full"; shadow: "none" | "sm" | "md"; border: boolean };
      position: PositionConfig;
    };
    shortcuts: {
      enabled: boolean;
      size: { widthPct: number; tileSize: number }; // widthPct: 40–140（%），tileSize: 44–84（px）
      style: { surface: "glass" | "solid"; radius: "sm" | "md" | "lg" | "full"; showNames: boolean; align: "center" | "start" };
      position: PositionConfig;
    };
  };
  plugins: {
    [pluginId: string]: {
      position: PositionConfig;
      size?: { widthPct: number }; // 可选，40–140（%）
    };
  };
};
```

### 清洗规则摘要

| 数据 | 规则 |
|---|---|
| `shortcuts` | 丢弃没有名称或网址的条目；补全协议头；重复 / 缺失的 id 重新生成 |
| `customEngines` | 丢弃名称或地址无效的条目；丢弃重名；id 与内置引擎或彼此冲突时重新生成 |
| `enginePrefs` | 只保留真实存在的 id；新出现的引擎补到 `order` 末尾；一个引擎都不剩时恢复全部内置 |
| `defaultEngine` | 指向不存在的引擎时视为未指定 |
| `glassOpacity` | 非数字回到 70；超出范围夹到 20–80；取整 |
| `layout` | 各模块尺寸按白名单区间夹取并取整；枚举与布尔值非法时回退默认值；`position` 偏移夹到 `[-48, 48]` / `[-45, 45]`；`plugins` 仅保留合法插件 ID、防御原型污染键、最多 100 项 |
| `wallpaper` | `file` 不匹配 `bing-YYYY-MM-DD.jpg` 时视为未设置 |
| `wallpaperRandom` | 年份不是 4 位数字则置空；起止颠倒时自动交换 |
| `iconCache` | 丢弃键不是 http(s) origin、data URL 非法或超长的条目；最多 120 条 |

### 容量限制

| 项目 | 限制 |
|---|---|
| 图标缓存条数 | 120 |
| 图标缓存总大小 | 4 MiB 字符（data URL 字符数，单条上限 200 KiB 字符），超出后淘汰最早的 |
| 单个图标文件 | 128 KB |
| 网址长度 | 4096 |
| 单个插件包 / JavaScript / CSS | 512 KiB / 256 KiB / 64 KiB |
| 已安装插件数量 | 50 |
| 单插件设置或私有数据 | 64 KiB |
| 全部插件私有数据 | 2 MiB |
| 普通插件 RPC 消息 | 64 KiB（初始化消息使用包大小上限） |

插件 `PluginRecord`、设置字段、授权和内容哈希的完整定义见
[插件开发指南](plugin-system/DEVELOPMENT.md) 与 [总体技术方案](plugin-system/README.md)。
运行状态、iframe、错误和 Pending RPC 不持久化。

## 2. 会话存储（`chrome.storage.session`）

浏览器关闭即清空。

| 键 | 类型 | 说明 |
|---|---|---|
| `sessionEngine` | `string` | 本次浏览器会话内手动选中的引擎 id |

启动时当前引擎的解析顺序：
**会话选择 → 默认引擎 → 最后一次使用 → 列表第一个**。

效果：指定了默认引擎后，每次启动浏览器都回到默认引擎；会话内手动切换的引擎
在关闭浏览器前一直保持。

## 3. localStorage

| 键 | 类型 | 说明 |
|---|---|---|
| `newtab:appearance` | `{ theme: string, glass: number, hiddenModules?: string[] }` | 首屏提示。`chrome.storage` 是异步的，为了在首帧前就用上正确的主题和隐藏禁用模块，`AppearanceService` 写回 `theme` / `glass`，`LayoutService` 写回 `hiddenModules`（两者合并更新、互不覆盖），`src/boot.js` 同步读取并设置 `data-theme`、`--glass` 与 `data-hide-*`。它只是缓存，丢了也不影响功能 |

直接用浏览器打开 `newtab.html` 调试时（没有 `chrome.storage`），持久存储退化为
`localStorage`，键名加前缀 `newtab:`（例如 `newtab:shortcuts`）；会话存储退化为 `sessionStorage`。

## 4. 壁纸文件（OPFS）

壁纸原图保存在扩展来源的私有文件系统（Origin Private File System）：

```
<OPFS 根>/pic/bing-2025-03-05.jpg
```

- 浏览器不允许扩展写入自己的安装目录，所以不会改动仓库里的任何文件
- 文件名由日期决定，同一天的壁纸重复下载会覆盖
- 「清理旧壁纸」删除除当前壁纸以外的全部文件
- 「恢复默认设置」不删除文件（可在壁纸面板里清理）

## 5. 插件源码文件（OPFS）

自定义插件源码与第一方壁纸分开存放：

```
<OPFS 根>/plugins/.staging/<随机安装 ID>/
<OPFS 根>/plugins/<插件 ID 哈希>/<内容 SHA-256>/{manifest.json,plugin.js,style.css}
```

- 安装先写暂存目录、回读校验，再写版本目录，最后通过 `Store.commitChecked()` 提交注册表指针
- 只有注册表当前或回滚指针引用的版本会保留；暂存与无引用版本在启动时清理
- 卸载但保留数据只删除源码和注册信息；选择删除数据才会移除对应设置与 `pluginData`
- 浏览器不能向扩展安装目录写入新文件，因此自定义源码不会进入发布 zip

## 6. 备份文件格式

导出的文件名：`newtab-backup-YYYY-MM-DD.json`。

```json
{
  "version": 1,
  "appName": "clean-newtab",
  "exportedAt": "2025-03-05T08:00:00.000Z",

  "theme": "auto",
  "glassOpacity": 70,

  "searchEngine": "bing",
  "defaultEngine": "",
  "customEngines": [
    { "id": "custom:m1abc1", "name": "知乎", "searchUrl": "https://www.zhihu.com/search?q=" }
  ],
  "enginePrefs": { "order": ["bing", "google", "custom:m1abc1"], "removed": ["baidu"] },

  "shortcuts": [
    { "id": "s1", "name": "GitHub", "url": "https://github.com" }
  ],

  "wallpaperRandom": { "enabled": false, "startYear": "", "endYear": "", "lastChangedAt": 0 },

  "layout": {
    "version": 1,
    "modules": { "...": "..." },
    "plugins": {}
  }
}
```

| 字段 | 由谁导出 / 导入 | 导入时缺失 |
|---|---|---|
| `version` `appName` `exportedAt` | `BackupService` | 忽略 |
| `theme` `glassOpacity` | `AppearanceService` | 保持当前值 |
| `searchEngine` `defaultEngine` `customEngines` `enginePrefs` | `EngineService` | 自定义引擎清空、顺序恢复默认、默认引擎取消 |
| `shortcuts` | `ShortcutService` | **导入失败**（这是判断「是不是备份文件」的依据） |
| `wallpaperRandom` | `WallpaperService` | 保持当前值 |
| `layout` | `LayoutService` | 保持当前值（兼容不含 `layout` 的 v1 旧备份） |

不进备份的数据：当前壁纸及其文件、图标缓存、壁纸索引缓存（都可以重新获取），以及自定义插件源码、授权、设置和私有数据。
插件通过单独的 `.cnp.json` 导出；导入普通配置不会安装或执行第三方代码。

导入是「先全部校验，再全部应用」：`shortcuts` 缺失或没有任何有效条目时，
整个导入中止，不会出现只导入了一半的状态。
