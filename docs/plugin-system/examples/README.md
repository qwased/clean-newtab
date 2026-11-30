# 自定义插件样例

本目录存放若干可直接参考或导入体验的本地插件示例，均遵循 [插件开发指南](../DEVELOPMENT.md) 与 [美术风格指南](../STYLE_GUIDE.md)，不进入扩展发布压缩包（`scripts/package.mjs` 只打包 `manifest.json`、`newtab.html`、`icons/` 和 `src/`）。

## 样例列表

| 目录 | 尺寸 | 能力 | 说明 |
|---|---|---|---|
| `quick-note/` | `full`（整宽） | `storage`、4 种设置项 | 随手记：本机持久化便签，支持设置项实时联动与跨标签页同步 |
| `focus-timer/` | `half`（半宽） | 无额外权限、`settings` | 专注计时：轻量番茄钟，支持开始/暂停/重置与自定义分钟数 |
| `todo-list/` | `half`（半宽） | `storage` | 今日待办：添加、勾选完成、清理已完成与本机持久化 |

## 导入或二次打包

1. **直接导入**：在扩展右上角打开「自定义插件」→「导入插件」，选择本目录下已打包好的 `.cnp.json` 文件；安装默认停用，检查源码后点击启用即可。
2. **修改源码后重新打包**：在仓库根目录运行：

```bash
npm run plugin:pack -- docs/plugin-system/examples/quick-note dist/quick-note.cnp.json
```
