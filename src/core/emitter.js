/**
 * 极简事件发射器。服务层用它向视图层广播状态变化，
 * 视图只订阅事件，服务不需要知道有哪些视图存在。
 */
export class Emitter {
  #listeners = new Map();

  /** 订阅事件，返回取消订阅函数 */
  on(event, listener) {
    let set = this.#listeners.get(event);
    if (!set) {
      set = new Set();
      this.#listeners.set(event, set);
    }
    set.add(listener);
    return () => set.delete(listener);
  }

  /** 触发事件；单个监听器抛错不影响其它监听器 */
  emit(event, payload) {
    const set = this.#listeners.get(event);
    if (!set) return;
    for (const listener of [...set]) {
      try {
        listener(payload);
      } catch (err) {
        console.error(`[emitter] "${event}" 监听器出错:`, err);
      }
    }
  }
}
