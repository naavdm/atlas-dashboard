// Deliberately expose no text, URLs, commands or OS options to the renderer.
// The app's process must be running. We don't register any launch agents.
const path = require("node:path");
const appId = "Atlas.Dashboard";
const toastId = "{EEAB9A51-B5C3-4D14-8278-5433F4FC2419}";

function useShortcut({ shell, app }, exe = process.execPath) {
  const shortcut = path.win32.join(
    app.getPath("appData"),
    "Microsoft",
    "Windows",
    "Start Menu",
    "Programs",
    "Atlas Dashboard.lnk",
  );
  const info = shell.readShortcutLink(shortcut);
  if (
    !info.target ||
    path.win32.normalize(info.target).toLowerCase() !== path.win32.normalize(exe).toLowerCase()
  )
    return false;
  if (info.appUserModelId === appId && info.toastActivatorClsid) return true;
  return shell.writeShortcutLink(shortcut, "update", {
    appUserModelId: appId,
    toastActivatorClsid: info.toastActivatorClsid || toastId,
  });
}
function sender(win, electron, platform = process.platform) {
  const { Notification } = electron;
  let last = 0,
    active,
    ready = false;
  return async function notify(kind) {
    if ((kind !== "test" && kind !== "reminder") || win.isDestroyed()) return "unavailable";
    const test = kind === "test";
    if (!test && win.isFocused()) return "foreground";
    if (Date.now() - last < (test ? 4000 : 60000)) return "busy";
    try {
      if (!Notification.isSupported()) return "unavailable";
      if (!ready && platform === "win32" && !useShortcut(electron)) return "shortcut";
      ready = true;
      last = Date.now();
      if (active) active.close();
      const note = new Notification({
        title: "Atlas Dashboard",
        body: test ? "Desktop reminder test." : "You have new reminders in Atlas.",
        silent: true,
      });
      active = note;
      note.once("click", () => {
        if (win.isDestroyed()) return;
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      });
      note.once("close", () => {
        if (active === note) active = undefined;
      });
      return await new Promise((resolve) => {
        const timeout = setTimeout(() => resolve("unconfirmed"), 5500);
        const finish = (status) => {
          clearTimeout(timeout);
          resolve(status);
        };
        note.once("show", () => finish("sent"));
        note.once("failed", () => finish("failed"));
        note.show();
      });
    } catch {
      return "unavailable";
    }
  };
}
module.exports = { appId, useShortcut, sender };
