import { isPlainObject, isSafeJsonValue, jsonByteLength, PLUGIN_LIMITS } from "../plugin-model.js";

export const PLUGIN_CHANNEL = "clean-newtab-plugin";
export const PLUGIN_PROTOCOL_VERSION = 1;

const CHILD_TYPES = new Set(["ready", "running", "error", "request", "stopped", "resize"]);
const PARENT_TYPES = new Set(["init", "response", "event", "stop"]);

export function createPluginMessage({ type, pluginId, instanceId, sessionToken, requestId = "", payload = null }) {
  return {
    channel: PLUGIN_CHANNEL,
    protocolVersion: PLUGIN_PROTOCOL_VERSION,
    type,
    pluginId,
    instanceId,
    sessionToken,
    requestId,
    payload
  };
}

/**
 * 将不可信消息规范化；不合法时返回 null。init 可以携带完整源码，其它消息走小载荷上限。
 */
export function normalizePluginMessage(raw, direction = "child") {
  if (!isPlainObject(raw) || raw.channel !== PLUGIN_CHANNEL || raw.protocolVersion !== PLUGIN_PROTOCOL_VERSION) return null;
  const allowed = direction === "child" ? CHILD_TYPES : PARENT_TYPES;
  if (typeof raw.type !== "string" || !allowed.has(raw.type)) return null;
  for (const key of ["pluginId", "instanceId", "sessionToken"]) {
    if (typeof raw[key] !== "string" || raw[key].length < 1 || raw[key].length > 160) return null;
  }
  if (raw.requestId !== undefined && (typeof raw.requestId !== "string" || raw.requestId.length > 80)) return null;
  if (!isSafeJsonValue(raw.payload)) return null;
  const message = createPluginMessage({
    type: raw.type,
    pluginId: raw.pluginId,
    instanceId: raw.instanceId,
    sessionToken: raw.sessionToken,
    requestId: raw.requestId || "",
    payload: raw.payload
  });
  const limit = raw.type === "init" ? PLUGIN_LIMITS.packageBytes : PLUGIN_LIMITS.messageBytes;
  return jsonByteLength(message) <= limit ? message : null;
}
