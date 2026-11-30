#!/usr/bin/env node
/** 把外部插件源码目录打包成管理器可导入的 .cnp.json，无第三方依赖。 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  normalizePluginPackage,
  PLUGIN_FORMAT,
  PLUGIN_FORMAT_VERSION,
  serializePluginPackage
} from "../src/features/plugin-manager/plugin-model.js";

const sourceArg = process.argv[2];
if (!sourceArg) {
  console.error("用法：npm run plugin:pack -- <插件源码目录> [输出文件]");
  process.exit(1);
}

const sourceDir = path.resolve(sourceArg);
try {
  const [manifestText, source, style] = await Promise.all([
    readFile(path.join(sourceDir, "plugin.json"), "utf8"),
    readFile(path.join(sourceDir, "plugin.js"), "utf8"),
    readFile(path.join(sourceDir, "style.css"), "utf8").catch((error) => {
      if (error.code === "ENOENT") return "";
      throw error;
    })
  ]);
  const result = normalizePluginPackage({
    format: PLUGIN_FORMAT,
    formatVersion: PLUGIN_FORMAT_VERSION,
    manifest: JSON.parse(manifestText),
    files: { "plugin.js": source, "style.css": style }
  });
  if (!result.ok) throw new Error(result.error);
  const output = path.resolve(process.argv[3] || `${result.value.manifest.id}.cnp.json`);
  await writeFile(output, `${serializePluginPackage(result.value)}\n`, { flag: "wx" });
  console.log(`已生成 ${output}`);
} catch (error) {
  const message = error.code === "EEXIST"
    ? "输出文件已存在，请选择另一个输出路径"
    : error instanceof SyntaxError ? "plugin.json 不是有效的 JSON" : error.message;
  console.error(`打包失败：${message}`);
  process.exitCode = 1;
}
