const { app, BrowserWindow, dialog, ipcMain, Menu, session, shell, screen } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const name = "Atlas Dashboard";
const origin = "https://atlas.invalid";
app.setName(name);
app.setPath("userData", path.join(app.getPath("appData"), name));
if (process.platform === "win32") app.setAppUserModelId("Atlas.Dashboard");

let win;
const profile = app.getPath("userData");
const workspace = path.join(profile, "workspace");
const preferences = path.join(profile, "integrations.json");
const snapshotDir = path.join(app.getPath("home"), ".atlas-local");

function loadTools() {
  delete process.env.ATLAS_CODEX_BIN;
  delete process.env.ATLAS_CLAUDE;
  process.env.ATLAS_SNAPSHOT_DIR = snapshotDir;
  if (!fs.existsSync(preferences)) return;
  const settings = JSON.parse(fs.readFileSync(preferences, "utf8"));
  if (settings.claude === true) process.env.ATLAS_CLAUDE = "1";
  if (typeof settings.codex === "string" && path.isAbsolute(settings.codex)) {
    process.env.ATLAS_CODEX_BIN = settings.codex;
    process.env.ATLAS_CLI_PATH = process.env.PATH || "";
    process.env.ATLAS_USER_HOME = app.getPath("home");
    process.env.CODEX_HOME ||= path.join(app.getPath("home"), ".codex");
  }
}

async function changeTool(tool) {
  const values = { codex: process.env.ATLAS_CODEX_BIN, claude: !!process.env.ATLAS_CLAUDE };
  const disconnect = !!values[tool];
  const codex = tool === "codex";
  const label = codex ? "Codex" : "Claude Code";
  const action = disconnect ? "Disconnect" : "Connect";
  if (codex && !disconnect) {
    const selection = await dialog.showOpenDialog(win, {
      title: "Choose your trusted Codex CLI executable", properties: ["openFile"],
      ...(process.platform === "win32" && {filters: [{name:"Codex", extensions:["exe"]}]}),
    });
    if (selection.canceled) return;
    const exe = selection.filePaths[0];
    if (path.basename(exe).toLowerCase() !== (process.platform === "win32" ? "codex.exe" : "codex"))
      return dialog.showErrorBox(name, "Select the Codex CLI executable (codex or codex.exe).");
    values.codex = exe;
  }
  const detail = disconnect ? "This stops new readings. Saved quota history stays on this device." :
    codex ? "Atlas will run this program to read usage limits. Only continue if you trust it.\n\n" + values.codex :
      "Atlas will read usage snapshots from the optional Claude Code status line helper. See the quota guide in the Atlas menu for setup.";
  const answer = await dialog.showMessageBox(win, {
    message: action + " " + label + "?", detail: detail + "\n\nHome will reload. Save any edits first.",
    buttons: [action, "Cancel"], defaultId: 1, cancelId: 1, type: "question",
  });
  if (answer.response !== 0) return;
  if (disconnect) delete values[tool];
  else if (!codex) values.claude = true;
  fs.writeFileSync(preferences + ".tmp", JSON.stringify(values), { mode: 0o600, flush: true });
  fs.renameSync(preferences + ".tmp", preferences);
  loadTools();
  win.reload();
}

function showMenu() {
  const toggle = (id, label, active) => ({
    label: (active ? "Disconnect " : "Connect ") + label + "…",
    click: () => changeTool(id).catch(() => dialog.showErrorBox(name, "Could not save your settings.")),
  });
  Menu.buildFromTemplate([
    {label: name + "   " + app.getVersion(), enabled:false},
    {type:"separator"},
    toggle("codex", "Codex", process.env.ATLAS_CODEX_BIN),
    toggle("claude", "Claude Code", process.env.ATLAS_CLAUDE),
    {label:"Quota setup guide", click: () => shell.openExternal("https://github.com/naavdm/atlas-dashboard/blob/main/docs/quota.md")},
    {label:"Show workspace files", click: () => shell.openPath(workspace)},
    {type:"separator"}, {role:"zoomIn"}, {role:"zoomOut"}, {role:"resetZoom"},
    {role:"togglefullscreen"}, {type:"separator"}, {role:"quit"},
  ]).popup({window: win});
}

async function open() {
  fs.mkdirSync(workspace, {recursive:true, mode:0o700});
  process.env.ATLAS_DESKTOP_DATA = workspace;
  loadTools();
  const { desktopRequest } = await import("./dist/server.mjs");
  const browser = session.defaultSession;
  browser.protocol.handle("https", desktopRequest);
  browser.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  browser.setPermissionCheckHandler(() => false);
  Menu.setApplicationMenu(null);
  const area = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    title: name, icon: path.join(__dirname, "icon.png"),
    width: Math.min(1480, area.width), height: Math.min(940, area.height),
    minWidth: Math.min(area.width, 680), minHeight: Math.min(area.height, 480),
    show: false, backgroundColor:"#030e16", titleBarStyle:"hidden",
    titleBarOverlay:{color:"#04121d", symbolColor:"#94bdd2", height:34},
    webPreferences:{sandbox:true, contextIsolation:true, nodeIntegration:false, preload:path.join(__dirname, "preload.cjs")},
  });
  win.webContents.setWindowOpenHandler(({url}) => {
    try {
      const link = new URL(url);
      if (link.protocol === "https:" && link.origin !== origin && !link.username && !link.password)
        shell.openExternal(link.href).catch(() => dialog.showErrorBox(name, "Could not open this link."));
    } catch { /* Deny invalid URLs. */ }
    return {action:"deny"};
  });
  win.webContents.on("will-frame-navigate", event => {
    if (!event.url.startsWith(origin + "/")) event.preventDefault();
  });
  ipcMain.on("atlas-menu", event => {
    if (event.senderFrame === win.webContents.mainFrame && event.senderFrame.url.startsWith(origin + "/")) showMenu();
  });
  win.webContents.on("before-input-event", (event, key) => {
    if (key.type !== "keyDown") return;
    if (key.key === "F11") win.setFullScreen(!win.isFullScreen());
    else if (key.control && key.key === ",") showMenu();
    else if (key.control && ["+", "=", "-", "0"].includes(key.key)) {
      const level = win.webContents.getZoomLevel();
      win.webContents.setZoomLevel(key.key === "0" ? 0 : Math.min(4, Math.max(-3, level + (key.key === "-" ? -1 : 1))));
    } else return;
    event.preventDefault();
  });
  win.once("ready-to-show", () => win.show());
  await win.loadURL(origin + "/");
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.whenReady().then(open).catch(() => {
    dialog.showErrorBox(name, "Atlas couldn’t open your dashboard. Check free space and access to your profile. Keep a backup before making changes.\n\n" + profile);
    app.quit();
  });
}
