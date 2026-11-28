/**
 * 生成发布用的安装包：dist/clean-newtab-<版本>.zip
 *
 * 只打包运行扩展所需的文件，并且用 git archive 从 HEAD 取出 ——
 * 这样「发布的包」永远等于「提交过的代码」，不会把测试脚本、截图、
 * 调试残留或未提交的临时改动带进商店或发布附件。
 *
 *   npm run package
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** 运行扩展必需的内容；其余目录（docs、tests、scripts）一律不进包 */
const INCLUDED = ["manifest.json", "newtab.html", "icons", "src"];

const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
const manifest = JSON.parse(readFileSync(path.join(ROOT, "manifest.json"), "utf8"));

if (manifest.version !== pkg.version) {
  console.error(`版本号不一致：manifest.json 是 ${manifest.version}，package.json 是 ${pkg.version}`);
  process.exit(1);
}

function git(args, options = {}) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", ...options });
}

try {
  git(["rev-parse", "--verify", "HEAD"], { stdio: "ignore" });
} catch {
  console.error("当前目录还不是 git 仓库，或者还没有任何提交。");
  process.exit(1);
}

const dirty = git(["status", "--porcelain", "--", ...INCLUDED]).trim();
if (dirty) {
  console.warn(`注意：以下文件有未提交的改动，包里取的是已提交的版本：\n${dirty}\n`);
}

const fileName = `clean-newtab-${manifest.version}.zip`;
const prefix = `clean-newtab-${manifest.version}`;
mkdirSync(path.join(ROOT, "dist"), { recursive: true });

git([
  "archive",
  "--format=zip",
  `--prefix=${prefix}/`,
  `--output=dist/${fileName}`,
  "HEAD",
  ...INCLUDED
]);

const bytes = statSync(path.join(ROOT, "dist", fileName)).size;
console.log(`已生成 dist/${fileName}（${(bytes / 1024).toFixed(1)} KB）`);
console.log(`包内目录：${prefix}/，包含 ${INCLUDED.join("、")}`);