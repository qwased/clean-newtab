import { FILE_PATTERN } from "./wallpaper-model.js";

const DIR_NAME = "pic";

/**
 * 壁纸文件存取：扩展来源的私有文件系统（OPFS）里的 pic/ 目录。
 * 浏览器不允许扩展写自己的安装目录，所以原图放在这里；刷新、重启后仍然保留。
 */
async function openDir(create) {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(DIR_NAME, { create });
}

export const wallpaperFiles = {
  /** 写入文件（同名覆盖）。失败时抛出，不会留下写了一半的文件 */
  async save(name, blob) {
    const dir = await openDir(true);
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    try {
      await writable.write(blob);
      await writable.close();
    } catch (err) {
      await writable.abort().catch(() => {});
      throw err;
    }
  },

  /** @returns {Promise<File | null>} 文件不存在时返回 null */
  async load(name) {
    try {
      const dir = await openDir(false);
      const handle = await dir.getFileHandle(name);
      return await handle.getFile();
    } catch {
      return null;
    }
  },

  async remove(name) {
    try {
      const dir = await openDir(false);
      await dir.removeEntry(name);
    } catch {
      // 文件本来就不存在
    }
  },

  /** @returns {Promise<{ name: string, size: number }[]>} 按文件名排序 */
  async list() {
    const files = [];
    try {
      const dir = await openDir(false);
      for await (const [name, handle] of dir.entries()) {
        if (!FILE_PATTERN.test(name)) continue;
        const file = await handle.getFile().catch(() => null);
        files.push({ name, size: file ? file.size : 0 });
      }
    } catch {
      // 目录还不存在：没有任何壁纸文件
    }
    return files.sort((a, b) => a.name.localeCompare(b.name));
  }
};
