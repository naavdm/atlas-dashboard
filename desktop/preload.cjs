const { ipcRenderer, contextBridge } = require("electron");
if (location.origin === "https://atlas.invalid" && window === window.top) {
  ipcRenderer.on("atlas-quota-guide", () =>
    window.dispatchEvent(new CustomEvent("atlas-guide", { detail: "quota" })),
  );
  contextBridge.exposeInMainWorld("atlasReminders", {
    test: () => ipcRenderer.invoke("atlas-reminder", "test"),
    notify: () => ipcRenderer.invoke("atlas-reminder", "reminder"),
  });
  contextBridge.exposeInMainWorld("atlasWearable", {
    read: (source) => ipcRenderer.invoke("atlas-wearable", source),
  });
  const projectPage = () =>
    ["https://atlas.invalid/", "https://atlas.invalid/LOCAL/workspace/home"].includes(
      location.href.split("#", 1)[0],
    );
  if (projectPage()) {
    // One trusted activation on the actual picker button, including Enter
    // and Space. A timer or a renderer-scripted click cannot open a dialog.
    let activated = false;
    let quotaAction;
    let subscriber;
    const latest = new Map();
    const available = () =>
      projectPage() &&
      document.hasFocus() &&
      navigator.userActivation?.isActive &&
      !document.documentElement?.hasAttribute("data-atlas-preview");
    window.addEventListener(
      "click",
      (event) => {
        activated = event.isTrusted && !!event.target?.closest?.("button[data-atlas-project-picker]");
        quotaAction =
          event.isTrusted &&
          event.target?.closest?.("button[data-atlas-quota-access]")?.dataset?.atlasQuotaAccess;
        if (activated || quotaAction)
          setTimeout(() => {
            activated = false;
            quotaAction = undefined;
          }, 0);
      },
      true,
    );
    ipcRenderer.on("atlas-quota-changed", (_event, tool, enabled) => {
      if (!projectPage() || !["codex", "claude"].includes(tool) || typeof enabled !== "boolean") return;
      latest.set(tool, enabled);
      subscriber?.(tool, enabled);
    });
    contextBridge.exposeInMainWorld("atlasQuota", {
      change: (...args) => {
        const action = quotaAction;
        quotaAction = undefined;
        if (
          args.length ||
          !["codex-find", "codex-connect", "codex-disconnect", "claude-connect", "claude-disconnect"].includes(action) ||
          !available()
        )
          return Promise.resolve("unavailable");
        return ipcRenderer.invoke("atlas-quota-access", action);
      },
      subscribe: (listener) => {
        if (typeof listener !== "function") return;
        subscriber = listener;
        latest.forEach((enabled, tool) => listener(tool, enabled));
        return () => {
          if (subscriber === listener) subscriber = undefined;
        };
      },
    });
    contextBridge.exposeInMainWorld("atlasProjectFolder", {
      choose: (...args) => {
        const allowed = activated && !args.length && available();
        activated = false;
        if (!allowed) return Promise.resolve("unavailable");
        return ipcRenderer.invoke("atlas-project-folder");
      },
    });
  }
}
window.addEventListener("DOMContentLoaded", () => {
  if (location.origin !== "https://atlas.invalid" || window !== window.top) return;
  const bar = document.createElement("header");
  bar.className = "desktop-title";
  const menu = document.createElement("button");
  menu.type = "button";
  menu.title = "Atlas menu (Ctrl+,)";
  menu.setAttribute("aria-label", "Atlas menu");
  menu.setAttribute("aria-haspopup", "menu");
  menu.textContent = "Atlas Dashboard";
  menu.addEventListener("click", () => ipcRenderer.send("atlas-menu"));
  bar.append(menu);
  document.body.prepend(bar);
});
