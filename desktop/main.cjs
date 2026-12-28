const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  session,
  shell,
  screen,
  safeStorage,
  Notification,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const reminders = require("./reminders.cjs");
const name = "Atlas Dashboard";
const origin = "https://atlas.invalid";
app.setName(name);
app.setPath("userData", path.join(app.getPath("appData"), name));
if (process.platform === "win32") app.setAppUserModelId(reminders.appId);

let win, modes;
const profile = app.getPath("userData");
const workspace = path.join(profile, "workspace");
const preferences = path.join(profile, "integrations.json");
const snapshotDir = path.join(app.getPath("home"), ".atlas-local");

function loadTools() {
  delete process.env.ATLAS_CODEX_BIN;
  delete process.env.ATLAS_CLAUDE;
  process.env.ATLAS_SNAPSHOT_DIR = snapshotDir;
  process.env.ATLAS_USER_HOME = app.getPath("home");
  if (!fs.existsSync(preferences)) return;
  const settings = JSON.parse(fs.readFileSync(preferences, "utf8"));
  if (settings.claude === true) process.env.ATLAS_CLAUDE = "1";
  if (typeof settings.codex === "string" && path.isAbsolute(settings.codex)) {
    process.env.ATLAS_CODEX_BIN = settings.codex;
    process.env.ATLAS_CLI_PATH = process.env.PATH || "";
    process.env.CODEX_HOME ||= path.join(app.getPath("home"), ".codex");
  }
}

let quotaAccess, localRegistered=false;
async function changeTool(tool, enabled) {
  const outcome = await quotaAccess.menu(tool, enabled);
  if (outcome === "invalid")
    dialog.showErrorBox(name, "Select a local, executable Codex CLI file (codex or codex.exe).");
  else if (outcome === "unavailable") dialog.showErrorBox(name, "Could not save your quota settings.");
}

function showMenu() {
  const toggle = (id, label, active) => ({
    label: (active ? "Disconnect " : "Connect ") + label + "…",
    click: () => void changeTool(id, !active),
  });
  Menu.buildFromTemplate([
    { label: name + "   " + app.getVersion(), enabled: false },
    { type: "separator" },
    { label: "Change workspace mode…", click: () => modes.show() },
    toggle("codex", "Codex", process.env.ATLAS_CODEX_BIN),
    toggle("claude", "Claude Code", process.env.ATLAS_CLAUDE),
    {
      label: "Quota setup guide",
      click: () => win.webContents.send("atlas-quota-guide"),
    },
    { label: "Show workspace files", click: () => shell.openPath(workspace) },
    { type: "separator" },
    { role: "zoomIn" },
    { role: "zoomOut" },
    { role: "resetZoom" },
    { role: "togglefullscreen" },
    { type: "separator" },
    { role: "quit" },
  ]).popup({ window: win });
}

async function open() {
  if (win && !win.isDestroyed()) {win.show();return win;}
  fs.mkdirSync(workspace, { recursive: true, mode: 0o700 });
  process.env.ATLAS_DESKTOP_DATA = workspace;
  loadTools();
  const { desktopRequest, parseWearable, installKeyStore, projectFolderPicker, desktopQuota } =
    await import("./dist/server.mjs");
  try {
    if (
      safeStorage.isEncryptionAvailable() &&
      (process.platform !== "linux" ||
        ["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"].includes(
          safeStorage.getSelectedStorageBackend(),
        ))
    ) {
      installKeyStore({
        encrypt: (value) => safeStorage.encryptString(value).toString("base64"),
        decrypt: (value) => safeStorage.decryptString(Buffer.from(value, "base64")),
      });
    }
  } catch {
    /* Without an OS vault, sessions are memory only. */
  }
  const browser = session.defaultSession;
  if (!localRegistered) browser.protocol.handle("https", desktopRequest);
  browser.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  browser.setPermissionCheckHandler(() => false);
  Menu.setApplicationMenu(null);
  const area = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    title: name,
    icon: path.join(__dirname, "icon.png"),
    width: Math.min(1480, area.width),
    height: Math.min(940, area.height),
    minWidth: Math.min(area.width, 680),
    minHeight: Math.min(area.height, 480),
    show: false,
    backgroundColor: "#030e16",
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#04121d", symbolColor: "#94bdd2", height: 34 },
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const link = new URL(url);
      if (link.protocol === "https:" && link.origin !== origin && !link.username && !link.password)
        shell.openExternal(link.href).catch(() => dialog.showErrorBox(name, "Could not open this link."));
    } catch {
      /* Deny invalid URLs. */
    }
    return { action: "deny" };
  });
  win.webContents.on("will-frame-navigate", (event) => {
    if (!event.url.startsWith(origin + "/")) event.preventDefault();
  });
  quotaAccess = desktopQuota({
    win,
    pick: () =>
      dialog.showOpenDialog(win, {
        title: "Choose your trusted Codex CLI executable",
        properties: process.platform === "win32" ? ["openFile", "dontAddToRecent"] : ["openFile"],
        ...(process.platform === "win32" && { filters: [{ name: "Codex", extensions: ["exe"] }] }),
      }),
    confirm: (options) => dialog.showMessageBox(win, options),
    persist: (values) => {
      const file = preferences + "." + require("node:crypto").randomUUID() + ".tmp";
      fs.writeFileSync(file, JSON.stringify(values), { mode: 0o600, flag: "wx", flush: true });
      fs.renameSync(file, preferences);
      loadTools();
    },
    changed: (tool, enabled) => win.webContents.send("atlas-quota-changed", tool, enabled),
  });
  localRegistered = true;
  for (const channel of ["atlas-quota-access","atlas-project-folder","atlas-wearable","atlas-reminder"]) ipcMain.removeHandler(channel);
  ipcMain.removeAllListeners("atlas-menu");
  ipcMain.handle("atlas-quota-access", quotaAccess.request);
  ipcMain.handle(
    "atlas-project-folder",
    projectFolderPicker(win, () =>
      dialog.showOpenDialog(win, {
        title: "Choose your project folder",
        buttonLabel: "Use this folder",
        properties: process.platform === "win32" ? ["openDirectory", "dontAddToRecent"] : ["openDirectory"],
      }),
    ),
  );
  // No renderer-controlled paths or raw files cross the boundary. Keep this
  // separate from the loopback transport and never fall back to another account.
  ipcMain.handle("atlas-wearable", async (event, source) => {
    if (event.senderFrame !== win.webContents.mainFrame || !event.senderFrame.url.startsWith(origin + "/"))
      return null;
    const paths = new Map([
      ["helper", path.join(app.getPath("home"), ".atlas-wearable", "latest.json")],
      ["collector", path.join(app.getPath("home"), ".local", "state", "atlas-garmin", "latest.json")],
      ...["oura", "whoop", "polar"].map((key) => [
        key,
        path.join(app.getPath("home"), ".atlas-wearable", key + ".json"),
      ]),
    ]);
    if (source !== "connect" && !paths.has(source)) return null;
    for (const [id, file] of paths) {
      if (source === "connect" ? !["helper", "collector"].includes(id) : source !== id) continue;
      try {
        const stat = await fs.promises.lstat(file);
        if (!stat.isFile() || stat.size > 1024 * 1024) return null;
        const provider = ["helper", "collector"].includes(id) ? "garmin" : id;
        const rows = parseWearable(await fs.promises.readFile(file, "utf8"), provider);
        return { id, rows, modified: stat.mtimeMs };
      } catch (error) {
        if (error.code !== "ENOENT") return null;
      }
    }
    return null;
  });
  const sendReminder = reminders.sender(win, { app, shell, Notification });
  ipcMain.handle("atlas-reminder", (event, kind) => {
    if (
      win.isDestroyed() ||
      !event.senderFrame ||
      event.senderFrame !== win.webContents.mainFrame ||
      !event.senderFrame.url.startsWith(origin + "/")
    )
      return "unavailable";
    return sendReminder(kind);
  });
  ipcMain.on("atlas-menu", (event) => {
    if (event.senderFrame === win.webContents.mainFrame && event.senderFrame.url.startsWith(origin + "/"))
      showMenu();
  });
  win.webContents.on("before-input-event", (event, key) => {
    if (key.type !== "keyDown") return;
    if (key.key === "F11") win.setFullScreen(!win.isFullScreen());
    else if (key.control && key.key === ",") showMenu();
    else if (key.control && ["+", "=", "-", "0"].includes(key.key)) {
      const level = win.webContents.getZoomLevel();
      win.webContents.setZoomLevel(
        key.key === "0" ? 0 : Math.min(4, Math.max(-3, level + (key.key === "-" ? -1 : 1))),
      );
    } else return;
    event.preventDefault();
  });
  win.once("ready-to-show", () => win.show());
  await win.loadURL(origin + "/");
  return win;
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => modes?.focus());
  app.on("window-all-closed", () => app.quit());
  app
    .whenReady()
    .then(() => {
      modes = require("./modes.cjs").nativeModes(profile,workspace,open);
      return modes.start();
    })
    .catch((error) => {
      const message = error?.code === "ATLAS_UPGRADE"
        ? error.message
        : "Atlas couldn’t open your dashboard. Check free space and access to your profile. Keep a backup before making changes.";
      dialog.showErrorBox(
        name,
        message + "\n\n" + profile,
      );
      app.quit();
    });
}
