import { normalizePluginPackage, PLUGIN_FORMAT, PLUGIN_FORMAT_VERSION, serializePluginPackage } from "./plugin-model.js";

const ROOT_DIR = "plugins";
const STAGING_DIR = ".staging";
const encoder = new TextEncoder();

async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function writeText(dir, name, text) {
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  try {
    await writable.write(text);
    await writable.close();
  } catch (err) {
    await writable.abort().catch(() => {});
    throw err;
  }
}

async function readText(dir, name) {
  const handle = await dir.getFileHandle(name);
  return (await handle.getFile()).text();
}

/** 插件源码的 OPFS 仓库。注册表提交前，文件只在暂存或无引用版本目录中。 */
export class PluginFiles {
  async #open(path, create) {
    if (!navigator.storage?.getDirectory) throw new Error("当前环境不支持插件私有文件系统");
    let dir = await navigator.storage.getDirectory();
    for (const part of [ROOT_DIR, ...path]) {
      dir = await dir.getDirectoryHandle(part, { create });
    }
    return dir;
  }

  async #idHash(id) {
    return (await sha256(id)).slice(0, 32);
  }

  /** 写入并回读校验，返回内容哈希；调用方随后再提交注册表。 */
  async stage(input) {
    const normalized = normalizePluginPackage(input);
    if (!normalized.ok) throw new Error(normalized.error);
    const pkg = normalized.value;
    const contentHash = await sha256(serializePluginPackage(pkg));
    const idHash = await this.#idHash(pkg.manifest.id);
    const token = crypto.randomUUID();
    const staging = await this.#open([STAGING_DIR, token], true);
    const files = {
      "manifest.json": JSON.stringify(pkg.manifest, null, 2),
      "plugin.js": pkg.files["plugin.js"],
      "style.css": pkg.files["style.css"]
    };
    try {
      for (const [name, text] of Object.entries(files)) await writeText(staging, name, text);
      for (const [name, text] of Object.entries(files)) {
        if (await readText(staging, name) !== text) throw new Error("插件文件回读校验失败");
      }
      const version = await this.#open([idHash, contentHash], true);
      for (const [name, text] of Object.entries(files)) await writeText(version, name, text);
      for (const [name, text] of Object.entries(files)) {
        if (await readText(version, name) !== text) throw new Error("插件版本文件回读校验失败");
      }
      return { contentHash };
    } finally {
      const parent = await this.#open([STAGING_DIR], true);
      await parent.removeEntry(token, { recursive: true }).catch(() => {});
    }
  }

  /** 读取并重新校验内容哈希；任何缺失或篡改都使插件无法启动。 */
  async load(id, contentHash) {
    const idHash = await this.#idHash(id);
    const dir = await this.#open([idHash, contentHash], false);
    const [manifestText, source, style] = await Promise.all([
      readText(dir, "manifest.json"),
      readText(dir, "plugin.js"),
      readText(dir, "style.css")
    ]);
    const raw = {
      format: PLUGIN_FORMAT,
      formatVersion: PLUGIN_FORMAT_VERSION,
      manifest: JSON.parse(manifestText),
      files: { "plugin.js": source, "style.css": style }
    };
    const result = normalizePluginPackage(raw);
    if (!result.ok) throw new Error(result.error);
    if (await sha256(serializePluginPackage(result.value)) !== contentHash) {
      throw new Error("插件源码完整性校验失败");
    }
    return result.value;
  }

  async discard(id, contentHash) {
    const idHash = await this.#idHash(id);
    const dir = await this.#open([idHash], false);
    await dir.removeEntry(contentHash, { recursive: true });
  }

  async remove(id) {
    const idHash = await this.#idHash(id);
    const root = await this.#open([], false);
    await root.removeEntry(idHash, { recursive: true });
  }

  /** 清理暂存区和不再被当前/回滚指针引用的版本。 */
  async cleanup(records) {
    let root;
    if (!records.length) {
      try {
        root = await this.#open([], false);
      } catch {
        return;
      }
    } else {
      root = await this.#open([], true);
    }
    await root.removeEntry(STAGING_DIR, { recursive: true }).catch(() => {});
    const allowed = new Map();
    for (const record of records) {
      const hashes = new Set([record.contentHash, record.previousContentHash].filter(Boolean));
      allowed.set(await this.#idHash(record.id), hashes);
    }
    for await (const [idHash, handle] of root.entries()) {
      if (handle.kind !== "directory" || idHash === STAGING_DIR) continue;
      if (!allowed.has(idHash)) {
        await root.removeEntry(idHash, { recursive: true }).catch(() => {});
        continue;
      }
      const keep = allowed.get(idHash);
      for await (const [hash, version] of handle.entries()) {
        if (version.kind === "directory" && !keep.has(hash)) {
          await handle.removeEntry(hash, { recursive: true }).catch(() => {});
        }
      }
    }
  }
}
