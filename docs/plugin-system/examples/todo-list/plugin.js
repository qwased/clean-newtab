definePlugin({
  async activate(context) {
    const { root, signal, storage } = context;
    root.className = "todo-card";

    let items = normalizeItems(await storage.get("items", [
      { id: "sample-1", text: "回顾今日重要事项", done: false },
      { id: "sample-2", text: "整理桌面快捷方式", done: true }
    ]));

    function normalizeItems(raw) {
      if (!Array.isArray(raw)) return [];
      return raw
        .filter((item) => item && typeof item.text === "string" && item.text.trim())
        .slice(0, 50)
        .map((item, index) => ({
          id: typeof item.id === "string" && item.id ? item.id : `item-${index}`,
          text: item.text.trim().slice(0, 100),
          done: item.done === true
        }));
    }

    const head = document.createElement("div");
    head.className = "todo-card__head";

    const title = document.createElement("h2");
    title.className = "todo-card__title";
    title.textContent = "今日待办";

    const countTag = document.createElement("span");
    countTag.className = "tag";

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "btn btn--ghost btn--sm";
    clearBtn.textContent = "清除已完成";

    const headRight = document.createElement("div");
    headRight.className = "todo-card__meta";
    headRight.append(countTag, clearBtn);
    head.append(title, headRight);

    const form = document.createElement("form");
    form.className = "todo-card__form";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "input todo-card__input";
    input.maxLength = 100;
    input.placeholder = "添加待办并回车…";
    input.setAttribute("aria-label", "新待办事项");

    const addBtn = document.createElement("button");
    addBtn.type = "submit";
    addBtn.className = "btn btn--primary btn--sm";
    addBtn.textContent = "添加";
    form.append(input, addBtn);

    const list = document.createElement("ul");
    list.className = "todo-card__list";

    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "暂无待办事项。";

    const saveItems = async (next) => {
      items = next;
      render();
      await storage.set("items", items);
    };

    const render = () => {
      const pending = items.filter((item) => !item.done).length;
      const completed = items.length - pending;
      countTag.textContent = `${pending} 未完成`;
      clearBtn.hidden = completed === 0;
      empty.hidden = items.length > 0;

      const nodes = items.map((item) => {
        const li = document.createElement("li");
        li.className = "todo-card__item";
        if (item.done) li.classList.add("is-done");

        const label = document.createElement("label");
        label.className = "todo-card__label";

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = item.done;
        checkbox.addEventListener("change", () => {
          void saveItems(items.map((entry) => (
            entry.id === item.id ? { ...entry, done: checkbox.checked } : entry
          )));
        }, { signal });

        const text = document.createElement("span");
        text.className = "todo-card__text";
        text.textContent = item.text;

        label.append(checkbox, text);

        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "btn btn--ghost btn--sm todo-card__remove";
        removeBtn.textContent = "删除";
        removeBtn.setAttribute("aria-label", `删除「${item.text}」`);
        removeBtn.addEventListener("click", () => {
          void saveItems(items.filter((entry) => entry.id !== item.id));
        }, { signal });

        li.append(label, removeBtn);
        return li;
      });
      list.replaceChildren(...nodes);
    };

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      input.value = "";
      const next = [{ id: crypto.randomUUID(), text: text.slice(0, 100), done: false }, ...items].slice(0, 50);
      void saveItems(next);
    }, { signal });

    clearBtn.addEventListener("click", () => {
      void saveItems(items.filter((item) => !item.done));
    }, { signal });

    storage.onChange((change) => {
      if (change.external && (change.key === "items" || change.clear)) {
        items = normalizeItems(change.value);
        render();
      }
    });

    context.onDispose(() => root.replaceChildren());
    render();
    if (!signal.aborted) root.replaceChildren(head, form, empty, list);
  }
});
