definePlugin({
  activate(context) {
    const { root, signal } = context;
    root.className = "focus-card";

    const head = document.createElement("div");
    head.className = "focus-card__head";

    const title = document.createElement("h2");
    title.className = "focus-card__title";
    title.textContent = "今日专注";

    const badge = document.createElement("span");
    badge.className = "tag";

    head.append(title, badge);

    const display = document.createElement("div");
    display.className = "focus-card__time";
    display.setAttribute("role", "timer");
    display.setAttribute("aria-live", "off");

    const actions = document.createElement("div");
    actions.className = "focus-card__actions";

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "btn btn--primary btn--sm";

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "btn btn--outline btn--sm";
    resetBtn.textContent = "重置";

    actions.append(toggleBtn, resetBtn);

    let durationSeconds = (Number(context.settings.minutes) || 25) * 60;
    let remaining = durationSeconds;
    let timerId = 0;

    const format = (seconds) => {
      const m = String(Math.floor(seconds / 60)).padStart(2, "0");
      const s = String(seconds % 60).padStart(2, "0");
      return `${m}:${s}`;
    };

    const render = () => {
      badge.textContent = timerId ? "进行中" : `${Math.round(durationSeconds / 60)} 分钟`;
      display.textContent = format(remaining);
      toggleBtn.textContent = timerId ? "暂停" : remaining < durationSeconds && remaining > 0 ? "继续" : "开始专注";
      resetBtn.disabled = !timerId && remaining === durationSeconds;
    };

    const stopTimer = () => {
      if (!timerId) return;
      clearInterval(timerId);
      timerId = 0;
    };

    const reset = () => {
      stopTimer();
      remaining = durationSeconds;
      render();
    };

    toggleBtn.addEventListener("click", () => {
      if (timerId) {
        stopTimer();
        render();
        return;
      }
      if (remaining <= 0) remaining = durationSeconds;
      timerId = setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          remaining = 0;
          stopTimer();
          void context.host.notify("专注计时结束");
        }
        render();
      }, 1000);
      render();
    }, { signal });

    resetBtn.addEventListener("click", reset, { signal });

    context.onSettingsChange((next) => {
      const nextSeconds = (Number(next.minutes) || 25) * 60;
      if (nextSeconds !== durationSeconds) {
        durationSeconds = nextSeconds;
        if (!timerId) remaining = durationSeconds;
        render();
      }
    });

    context.onDispose(() => {
      stopTimer();
      root.replaceChildren();
    });

    render();
    root.replaceChildren(head, display, actions);
  }
});
