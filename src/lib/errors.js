/**
 * UserError：message 是写给用户看的中文说明，可以直接显示在界面上。
 * 其它异常（TypeError、网络错误等）的 message 是给开发者看的，不应直接展示。
 */
export class UserError extends Error {
  constructor(message) {
    super(message);
    this.name = "UserError";
  }
}

/**
 * 把任意异常转成可以展示给用户的文案。
 * @param {unknown} err
 * @param {{ fallback: string, timeout?: string }} messages
 *   fallback：未知错误时的文案；timeout：请求被超时中止时的文案（缺省同 fallback）
 */
export function toUserMessage(err, { fallback, timeout = fallback }) {
  if (err instanceof UserError) return err.message;
  if (err && err.name === "AbortError") return timeout;
  return fallback;
}
