/** 测试用的替身对象。 */

/**
 * 内存里的假存储区，接口与 src/core/storage.js 的适配器相同。
 * 额外提供 emitExternal() 模拟「其它标签页写入」。
 */
export class FakeArea {
  constructor(initial = {}) {
    this.data = structuredClone(initial);
    this.writes = [];
    this.listeners = [];
    /** 设为一个 Promise 可以让 set() 挂起，用来模拟「写入还没落盘」 */
    this.gate = null;
  }

  async get(defaults) {
    const result = {};
    for (const [key, fallback] of Object.entries(defaults)) {
      result[key] = key in this.data ? structuredClone(this.data[key]) : fallback;
    }
    return result;
  }

  async set(patch) {
    if (this.gate) await this.gate;
    if (this.writeError) throw this.writeError;
    this.writes.push(structuredClone(patch));
    Object.assign(this.data, structuredClone(patch));
  }

  async setChecked(patch) {
    await this.set(patch);
  }

  async remove(key) {
    delete this.data[key];
  }

  onChange(listener) {
    this.listeners.push(listener);
  }

  /** 模拟其它标签页写入：更新数据并通知监听者 */
  emitExternal(patch) {
    Object.assign(this.data, structuredClone(patch));
    for (const listener of this.listeners) listener(structuredClone(patch));
  }
}
