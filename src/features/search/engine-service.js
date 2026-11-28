import { Emitter } from "../../core/emitter.js";
import {
  EMPTY_PREFS,
  buildEngineList,
  buildSearchUrl,
  createCustomEngineId,
  moveInOrder,
  pickEngineId,
  sanitizeCustomEngines,
  sanitizeEnginePrefs,
  validateNewEngine
} from "./engine-model.js";

const KEY = {
  last: "searchEngine",
  default: "defaultEngine",
  customs: "customEngines",
  prefs: "enginePrefs"
};
const SESSION_KEY = "sessionEngine";

const asString = (value) => (typeof value === "string" ? value : "");

/**
 * 搜索引擎服务：引擎列表、当前引擎、默认引擎的唯一数据入口。
 *
 * 「当前引擎」的三层记忆：
 *   会话选择（浏览器关闭即忘） > 默认引擎（用户指定） > 最后一次使用（持久）
 *
 * 事件：change —— 列表 / 当前引擎 / 默认引擎任一变化时触发，视图整体重绘即可
 */
export class EngineService extends Emitter {
  #store;
  #session;
  #list = [];
  #prefs = EMPTY_PREFS;
  #currentId = "";

  constructor(store, session) {
    super();
    this.#store = store;
    this.#session = session;
    store.define(KEY.last, { fallback: "", sanitize: asString });
    store.define(KEY.default, { fallback: "", sanitize: asString });
    store.define(KEY.customs, { fallback: [], sanitize: sanitizeCustomEngines });
    // enginePrefs 的合法性依赖自定义引擎列表，这里先原样读入，在 #rebuild 里统一清洗
    store.define(KEY.prefs, { fallback: EMPTY_PREFS });
    for (const key of Object.values(KEY)) {
      store.onExternalChange(key, () => this.#syncFromOtherTab());
    }
  }

  async init() {
    this.#rebuild();
    const stored = await this.#session.get({ [SESSION_KEY]: "" });
    this.#currentId = pickEngineId(this.#ids, {
      sessionId: stored[SESSION_KEY],
      defaultId: this.defaultId,
      lastId: this.#lastId
    });
  }

  // ---------- 读取 ----------

  /** 当前可见的引擎，顺序即展示顺序 */
  get engines() {
    return this.#list;
  }

  get current() {
    return this.find(this.#currentId) || this.#list[0] || null;
  }

  /** 用户指定的默认引擎 id；空串表示「不指定」。指向已删除的引擎时自动失效 */
  get defaultId() {
    const id = this.#store.get(KEY.default);
    return this.#has(id) ? id : "";
  }

  /** 被删除、可恢复的内置引擎数量 */
  get removedBuiltinCount() {
    return this.#prefs.removed.length;
  }

  find(id) {
    return this.#list.find((engine) => engine.id === id) || null;
  }

  /** 用当前引擎搜索 query 的完整地址 */
  searchUrlFor(query) {
    const engine = this.current;
    return engine ? buildSearchUrl(engine.searchUrl, query) : "";
  }

  // ---------- 修改 ----------

  /** 切换当前引擎：同时记为「最后一次使用」与「本次会话选择」 */
  select(id) {
    if (!this.#has(id)) return;
    this.#currentId = id;
    this.#store.set(KEY.last, id);
    this.#session.set({ [SESSION_KEY]: id });
    this.emit("change");
  }

  /** 指定默认引擎并立即切换过去；传空串表示取消指定 */
  async setDefault(id) {
    if (id && !this.#has(id)) return;
    if (id === this.defaultId) return;
    const write = this.#store.set(KEY.default, id);
    if (id) this.select(id);
    else this.emit("change");
    await write;
  }

  /** @returns {Promise<{ ok: true, engine: object } | { ok: false, error: string }>} */
  async addCustom(input) {
    const customs = this.#store.get(KEY.customs);
    const result = validateNewEngine(input, customs);
    if (!result.ok) return result;

    const engine = { id: createCustomEngineId(this.#allKnownIds()), ...result.value };
    const write = this.#store.patch({
      [KEY.customs]: [...customs, engine],
      [KEY.prefs]: { order: [...this.#prefs.order, engine.id], removed: [...this.#prefs.removed] }
    });
    this.#rebuild();
    this.emit("change");
    await write;
    return { ok: true, engine };
  }

  /**
   * 删除引擎（内置或自定义）。内置引擎只是记入 removed，可随时恢复。
   * @returns {Promise<{ ok: true, name: string } | { ok: false, error: string }>}
   */
  async remove(id) {
    const engine = this.find(id);
    if (!engine) return { ok: false, error: "该搜索引擎已不存在" };
    if (this.#list.length <= 1) return { ok: false, error: "至少需要保留一个搜索引擎" };

    const wasCurrent = this.#currentId === id;
    const removed = engine.custom ? [...this.#prefs.removed] : [...new Set([...this.#prefs.removed, id])];
    const patch = {
      [KEY.customs]: this.#store.get(KEY.customs).filter((item) => item.id !== id),
      [KEY.prefs]: { order: this.#prefs.order.filter((item) => item !== id), removed }
    };
    if (this.#store.get(KEY.default) === id) patch[KEY.default] = "";
    if (this.#store.get(KEY.last) === id) patch[KEY.last] = "";

    const write = this.#store.patch(patch);
    this.#rebuild();
    // 当前引擎被删：回退到默认引擎 → 最后一次使用 → 列表第一个
    if (wasCurrent) this.select(this.#preferredId());
    else this.emit("change");
    await write;
    return { ok: true, name: engine.name };
  }

  /** @param {"up" | "down"} direction */
  async move(id, direction) {
    const order = moveInOrder(this.#prefs.order, id, direction);
    if (!order) return;
    const write = this.#store.set(KEY.prefs, { order, removed: [...this.#prefs.removed] });
    this.#rebuild();
    this.emit("change");
    await write;
  }

  /** 恢复全部被删除的内置引擎（补在列表末尾），返回恢复的数量 */
  async restoreBuiltins() {
    const count = this.#prefs.removed.length;
    if (!count) return 0;
    const write = this.#store.set(KEY.prefs, { order: [...this.#prefs.order], removed: [] });
    this.#rebuild();
    this.emit("change");
    await write;
    return count;
  }

  // ---------- 备份参与者（见 features/backup/backup-service.js） ----------

  exportData() {
    return {
      searchEngine: this.#currentId,
      defaultEngine: this.defaultId,
      customEngines: this.#store.get(KEY.customs),
      enginePrefs: this.#prefs
    };
  }

  async importData(data) {
    // 先恢复自定义引擎与顺序，再解析默认 / 当前引擎，否则指向自定义引擎的选择会被判为无效
    const customs = sanitizeCustomEngines(data.customEngines);
    const prefs = sanitizeEnginePrefs(data.enginePrefs, customs);
    const ids = prefs.order;
    await this.#store.patch({
      [KEY.customs]: customs,
      [KEY.prefs]: prefs,
      [KEY.default]: ids.includes(data.defaultEngine) ? data.defaultEngine : ""
    });
    this.#rebuild();
    if (this.#has(data.searchEngine)) this.select(data.searchEngine);
    else if (!this.#has(this.#currentId)) this.select(this.#preferredId());
    else this.emit("change");
  }

  async reset() {
    await this.#store.patch({ [KEY.customs]: [], [KEY.prefs]: EMPTY_PREFS, [KEY.default]: "" });
    await this.#session.remove(SESSION_KEY);
    this.#rebuild();
    this.select(this.#list[0].id);
  }

  // ---------- 内部 ----------

  get #ids() {
    return this.#list.map((engine) => engine.id);
  }

  get #lastId() {
    return this.#store.get(KEY.last);
  }

  #has(id) {
    return typeof id === "string" && id !== "" && this.#list.some((engine) => engine.id === id);
  }

  #allKnownIds() {
    return [...this.#ids, ...this.#prefs.removed];
  }

  /** 没有会话选择时的回退顺序：默认引擎 → 最后一次使用 → 列表第一个 */
  #preferredId() {
    return pickEngineId(this.#ids, { defaultId: this.defaultId, lastId: this.#lastId });
  }

  /** 由存储中的原始数据重新推导出引擎列表 */
  #rebuild() {
    const customs = this.#store.get(KEY.customs);
    this.#prefs = sanitizeEnginePrefs(this.#store.get(KEY.prefs), customs);
    this.#list = buildEngineList(customs, this.#prefs);
  }

  #syncFromOtherTab() {
    this.#rebuild();
    if (this.#has(this.#currentId)) this.emit("change");
    else this.select(this.#preferredId());
  }
}
