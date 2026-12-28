const {ipcRenderer} = require("electron");
// No local APIs are exposed to hosted content.
window.addEventListener("DOMContentLoaded", () => {
  if (window !== window.top || location.protocol !== "https:") return;
  const bar = document.createElement("header");
  bar.className = "desktop-title";
  const menu = document.createElement("button");
  menu.type = "button";
  menu.textContent = "Atlas Host";
  menu.title = "Atlas menu (Ctrl+,)";
  menu.setAttribute("aria-label", "Atlas menu");
  menu.setAttribute("aria-haspopup", "menu");
  menu.addEventListener("click", e => { if (e.isTrusted) ipcRenderer.send("atlas-connected-menu"); });
  bar.append(menu);
  document.body.prepend(bar);
});
