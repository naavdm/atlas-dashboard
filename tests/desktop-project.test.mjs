import { test } from "node:test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { projectFolderPicker } = await moduleAt("src/desktop-project.ts");
const { isFolderChoice, validFolderLabel } = await moduleAt("src/shared/project-folder.ts");
const preload = await readFile(new URL("../desktop/preload.cjs", import.meta.url), "utf8");
const home = "https://atlas.invalid/";
const hash = (s) => createHash("sha256").update(s).digest("hex");
const fixture = (...filePaths) => ({ canceled: false, filePaths });

function desktop(show) {
  const mainFrame = { url: home + "#projects/import%2Fdirectory" };
  const win = { webContents: { mainFrame }, isFocused: () => true, isDestroyed: () => false };
  const event = { senderFrame: mainFrame, sender: win.webContents };
  return { win, event, mainFrame, choose: projectFolderPicker(win, show) };
}

test("Windows and Linux return a canonical digest and short label only", async () => {
  for (const [raw, canonical, label] of [
    ["C:\\Users\\Private\\My Project", "c:/users/private/my project", "My Project"],
    ["\\\\?\\C:\\Users\\Private\\New-App\\", "c:/users/private/new-app", "New-App"],
    ["\\\\Host\\Share\\Tools\\Orbit.Dash", "//host/share/tools/orbit.dash", "Orbit.Dash"],
    ["/home/private/Repos/Orbit", "/home/private/Repos/Orbit", "Orbit"],
    ["/home/private/Repos/项目一/", "/home/private/Repos/项目一", "项目一"],
  ]) {
    const { choose, event } = desktop(async () => fixture(raw));
    const result = await choose(event);
    assert.deepEqual(result, { key: hash(canonical), label });
    assert(isFolderChoice(result));
  }
});

test("reject roots, traversal and empty or multiple selections", async () => {
  for (const names of [[], ["/"], ["C:\\"], ["\\\\Host\\Share"], ["../work"], ["/work/../x"], ["/a", "/b"]]) {
    const { choose, event } = desktop(async () => fixture(...names));
    assert.equal(await choose(event), "invalid");
  }
});

test("unsafe names and native failures never disclose paths or credential-like text", async () => {
  for (const part of [
    ".hidden",
    "password=long-secret-value",
    "ghp_abcdefghijklmnopqrstuvwxyz",
    "account@example.invalid",
    "folder\\other",
    "app\u202ehtml",
    "<b>folder</b>",
    "a".repeat(90),
  ]) {
    const path = "/home/private/" + part;
    const { choose, event } = desktop(async () => fixture(path));
    assert.deepEqual(await choose(event), { key: hash(path), label: "Folder " + hash(path).slice(0, 6) });
  }
  const { choose, event } = desktop(async () => {
    throw Error("/home/private/Do not display");
  });
  assert.equal(await choose(event), "unavailable");
  for (const label of ["C:\\Work", "../Work", "token=abc123456", "\u202efake", "a".repeat(49)])
    assert.equal(validFolderLabel(label), false);
  const key = hash("/a");
  for (const value of [
    null,
    {},
    { key, label: "/a" },
    { key, label: "app", path: "/a" },
    { key: key.toUpperCase(), label: "app" },
  ])
    assert.equal(isFolderChoice(value), false);
});

const badAddresses = [
  "http://127.0.0.1/",
  "https://atlas.invalid.example/",
  "https://atlas.invalid@elsewhere.invalid/",
  "https://example@atlas.invalid/",
  home + "?preview=true",
  home + "app.js",
  home + "api/workspace",
  home + "LOCAL/workspace/home/other",
  "https://atlas.invalid:9100/",
];
test("only the top frame of the focused desktop window can ask without arguments", async () => {
  let calls = 0;
  const { win, event, mainFrame, choose } = desktop(async () => {
    calls++;
    return { canceled: true, filePaths: ["/private/test"] };
  });
  assert.equal(await choose(event, "/arbitrary"), "unavailable");
  assert.equal(await choose({ ...event, senderFrame: null }), "unavailable");
  assert.equal(await choose({ ...event, senderFrame: { ...mainFrame } }), "unavailable");
  assert.equal(await choose({ ...event, sender: { mainFrame } }), "unavailable");
  win.isFocused = () => false;
  assert.equal(await choose(event), "unavailable");
  win.isFocused = () => true;
  for (const address of badAddresses) {
    mainFrame.url = address;
    assert.equal(await choose(event), "unavailable");
  }
  assert.equal(calls, 0);
  mainFrame.url = home + "LOCAL/workspace/home#home/start-guided";
  assert.equal(await choose(event), null);
  assert.equal(calls, 1);
});

test("concurrent requests, closing and navigation discard pending results", async () => {
  for (const invalidate of [
    ({ win }) => (win.isDestroyed = () => true),
    ({ mainFrame }) => (mainFrame.url = home + "#other"),
    ({ win }) => (win.webContents.mainFrame = { url: home }),
    ({ event }) => (event.senderFrame = null),
  ]) {
    const { promise, resolve } = Promise.withResolvers();
    const state = desktop(() => promise);
    const first = state.choose(state.event);
    assert.equal(await state.choose(state.event), "unavailable");
    invalidate(state);
    resolve(fixture("/private/test"));
    assert.equal(await first, "unavailable");
  }
});

// Run the installed sandbox preload without opening an OS dialog or loading Electron.
function preloadAt(href, child = false) {
  const listeners = {};
  const window = { addEventListener: (name, fn) => (listeners[name] = fn) };
  window.top = child ? {} : window;
  const calls = [];
  const document = { hasFocus: () => true, documentElement: { hasAttribute: () => false } };
  const navigator = { userActivation: { isActive: true } };
  runInNewContext(preload, {
    location: new URL(href),
    window,
    document,
    navigator,
    setTimeout,
    require: () => ({
      contextBridge: { exposeInMainWorld: (key, value) => (window[key] = value) },
      ipcRenderer: { on() {}, invoke: async (...args) => void calls.push(args) },
    }),
  });
  return {
    choose: window.atlasProjectFolder?.choose,
    click: (isTrusted = true, picker = true) =>
      listeners.click({ isTrusted, target: { closest: () => picker } }),
    navigator,
    calls,
    document,
  };
}

test("preload requires a fresh, trusted, single-use gesture and excludes previews", async () => {
  for (const href of badAddresses) assert.equal(preloadAt(href).choose, undefined);
  assert.equal(preloadAt(home, true).choose, undefined);
  const { click, choose, calls, document, navigator } = preloadAt(home + "#projects");
  await choose();
  click(false);
  await choose();
  click(true, false);
  await choose();
  click();
  await choose("/renderer-path");
  click();
  await new Promise((done) => setTimeout(done, 10));
  await choose();
  click();
  navigator.userActivation.isActive = false;
  await choose();
  navigator.userActivation.isActive = true;
  click();
  document.documentElement.hasAttribute = () => true;
  await choose();
  document.documentElement.hasAttribute = () => false;
  assert.equal(calls.length, 0);
  click();
  await choose();
  await choose();
  assert.deepEqual(calls, [["atlas-project-folder"]]);
});
