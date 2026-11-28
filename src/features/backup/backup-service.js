const APP_NAME = "clean-newtab";
const FORMAT_VERSION = 1;

/**
 * 备份服务：把各功能模块的数据汇总成一个 JSON 文件，或从文件恢复。
 *
 * 它不认识任何具体功能，只依赖「参与者」约定。每个参与者（通常是一个服务）实现：
 *   exportData()              返回要写进备份的字段（普通对象，合并到备份的根对象上）
 *   importData(data)          从备份根对象里取出自己认识的字段并应用；缺字段时自行决定如何处理
 *   reset()                   恢复默认
 *   validateImport(data)?     可选。返回错误文案或 null；任何一个参与者报错，整个导入都不会开始
 *
 * 新功能要进备份，只需实现这几个方法并在 main.js 里加进参与者数组。
 */
export class BackupService {
  #participants;

  constructor(participants) {
    this.#participants = participants;
  }

  /** 生成备份内容（一个可以 JSON.stringify 的对象） */
  export() {
    const payload = {
      version: FORMAT_VERSION,
      appName: APP_NAME,
      exportedAt: new Date().toISOString()
    };
    for (const participant of this.#participants) Object.assign(payload, participant.exportData());
    return payload;
  }

  /**
   * 从备份文件的文本内容恢复。先全部校验、再全部应用，不会只导入一半。
   * @returns {Promise<{ ok: true, data: object } | { ok: false, error: string }>}
   */
  async import(jsonText) {
    let data;
    try {
      data = JSON.parse(jsonText);
    } catch {
      return { ok: false, error: "文件不是有效的 JSON" };
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { ok: false, error: "格式无效，请选择正确的备份文件" };
    }
    for (const participant of this.#participants) {
      const error = participant.validateImport?.(data);
      if (error) return { ok: false, error };
    }
    for (const participant of this.#participants) await participant.importData(data);
    return { ok: true, data };
  }

  /** 所有参与者恢复默认 */
  async reset() {
    for (const participant of this.#participants) await participant.reset();
  }
}
