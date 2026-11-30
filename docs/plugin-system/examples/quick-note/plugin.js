definePlugin({
  async activate(context) {
    const { root, signal, storage } = context;
    root.className = "quick-note";

    const head = document.createElement("div");
    head.className = "quick-note__head";

    const title = document.createElement("h2");
    title.className = "quick-note__title";
    title.textContent = "随手记";

    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = "本地";
    head.append(title, tag);

    const input = document.createElement("textarea");
    input.className = "input quick-note__input";
    input.setAttribute("aria-label", "便签内容");
    input.value = await storage.get("text", "");

    const foot = document.createElement("div");
    foot.className = "quick-note__foot";

    const status = document.createElement("span");
    status.className = "hint";
    status.setAttribute("role", "status");
    status.textContent = "仅保存于本机";

    const save = document.createElement("button");
    save.type = "button";
    save.className = "btn btn--primary btn--sm";
    save.textContent = "保存";

    const applySettings = (next) => {
      input.placeholder = typeof next.placeholder === "string" && next.placeholder
        ? next.placeholder
        : "记录此刻的想法…";
      input.rows = Number.isFinite(next.rows) ? next.rows : 3;
      root.classList.toggle("quick-note--compact", next.compact === true);
      root.classList.toggle("quick-note--subtle", next.tone === "subtle");
    };
    applySettings(context.settings);

    save.addEventListener("click", async () => {
      save.disabled = true;
      try {
        await storage.set("text", input.value);
        status.textContent = "已保存";
        await context.host.notify("便签已保存到本机");
      } catch (error) {
        if (!signal.aborted) status.textContent = error?.message || "保存失败";
      } finally {
        if (!signal.aborted) save.disabled = false;
      }
    }, { signal });

    context.onSettingsChange(applySettings);
    storage.onChange((change) => {
      if (change.external && (change.key === "text" || change.clear)) {
        input.value = typeof change.value === "string" ? change.value : "";
      }
    });

    context.onDispose(() => root.replaceChildren());
    if (signal.aborted) return;
    foot.append(status, save);
    root.replaceChildren(head, input, foot);
  }
});
