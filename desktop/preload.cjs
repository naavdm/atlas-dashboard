const { ipcRenderer } = require("electron");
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
