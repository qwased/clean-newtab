/** 轻量 DOM 工具。 */

/**
 * 创建元素：h("button", { class: "btn", type: "button", onClick: fn }, "文字")
 * - class / text / dataset / style 有专门处理
 * - attrs: { name: value } 强制按 HTML 特性写入（例如 draggable="false"，它的同名 DOM 属性是布尔值）
 * - onXxx 注册事件监听
 * - 其余键优先当作 DOM 属性（property），否则当作 HTML 特性（attribute）
 * - 值为 null / undefined / false 的键会被忽略
 */
export function h(tag, props = null, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") el.className = value;
    else if (key === "text") el.textContent = value;
    else if (key === "dataset") Object.assign(el.dataset, value);
    else if (key === "style") Object.assign(el.style, value);
    else if (key === "attrs") {
      for (const [name, attrValue] of Object.entries(value)) el.setAttribute(name, attrValue);
    } else if (key.startsWith("on") && typeof value === "function") {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key in el && !key.startsWith("aria")) el[key] = value;
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child);
  }
  return el;
}

/** 收集 root 内所有 [data-ref] 元素：{ refName: element } */
export function collectRefs(root) {
  const refs = {};
  root.querySelectorAll("[data-ref]").forEach((el) => {
    refs[el.dataset.ref] = el;
  });
  return refs;
}

/** 用一组 <option> 重填下拉框。options: [{ value, label }] */
export function fillSelect(select, options, selected = "") {
  select.replaceChildren(...options.map(({ value, label }) => h("option", { value, text: label })));
  select.value = selected;
}

/**
 * 让 parent 的子节点变成 desired（按顺序）：位置已经正确的节点不动，多余的移除。
 * 相比清空重建，节点上正在播放的动画、已加载的图片都不会被打断。
 */
export function reconcileChildren(parent, desired) {
  let cursor = parent.firstChild;
  for (const node of desired) {
    if (node === cursor) cursor = cursor.nextSibling;
    else parent.insertBefore(node, cursor);
  }
  while (cursor) {
    const next = cursor.nextSibling;
    cursor.remove();
    cursor = next;
  }
}

export function prefersReducedMotion() {
  return typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
