import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, writeFile, rm, mkdir, unlink, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { moduleAt } from "./modules.mjs";

const { codexLocations, findCodex } = await moduleAt("src/codex-discovery.ts");
const { desktopQuota } = await moduleAt("src/desktop-quota.ts");
const { quota, resetQuota } = await moduleAt("src/quota.ts");
const home = "https://atlas.invalid/";
const preload = await readFile(new URL("../desktop/preload.cjs", import.meta.url), "utf8");
const commandName = process.platform === "win32" ? "codex.exe" : "codex";
const canceled = { canceled: true, filePaths: [] };
const picked = (...filePaths) => ({ canceled: false, filePaths });

async function fixture(t) {
  const temp = await mkdtemp(join(tmpdir(), "quota-desktop-"));
  const old = Object.fromEntries(
    ["ATLAS_CODEX_BIN", "ATLAS_CLAUDE", "ATLAS_USER_HOME", "ATLAS_CLI_PATH"].map((k) => [k, process.env[k]]),
  );
  delete process.env.ATLAS_CODEX_BIN;
  delete process.env.ATLAS_CLAUDE;
  t.after(async () => {
    resetQuota();
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(temp, { recursive: true, force: true });
  });
  const file = join(temp, commandName);
  await writeFile(file, "", { mode: 0o700 });
  const frame = { url: home + "#integrations" };
  const win = { webContents: { mainFrame: frame }, isFocused: () => true, isDestroyed: () => false };
  const event = { sender: win.webContents, senderFrame: frame };
  const log = [];
  const state = {
    file,
    temp,
    event,
    win,
    frame,
    log,
    discover: () => findCodex([file]),
    choose: async () => picked(file),
    answer: async () => ({ response: 0 }),
    persist: (settings) => {
      if (settings.codex) process.env.ATLAS_CODEX_BIN = settings.codex;
      else delete process.env.ATLAS_CODEX_BIN;
      if (settings.claude) process.env.ATLAS_CLAUDE = "1";
      else delete process.env.ATLAS_CLAUDE;
    },
  };
  Object.assign(
    state,
    desktopQuota({
      win,
      discover: () => state.discover(),
      pick: () => {
        log.push("pick");
        return state.choose();
      },
      confirm: (params) => {
        log.push(params);
        return state.answer();
      },
      persist: (settings) => {
        log.push("persist");
        state.persist(settings);
      },
      changed: (tool, enabled) => log.push({ tool, enabled }),
    }),
  );
  return state;
}

test("native confirmation is separate from selecting a binary and neither reader reloads Home", async (t) => {
  const { request, event, file, menu, log } = await fixture(t);
  assert.equal(await request(event, "codex-connect"), "changed");
  assert.equal(process.env.ATLAS_CODEX_BIN, file);
  assert.equal(log[0], "pick");
  assert.equal(log[1].defaultId, 1);
  assert.equal(log[1].cancelId, 1);
  assert.deepEqual(log[1].buttons, ["Connect", "Cancel"]);
  assert(log[1].detail.endsWith(file));
  assert.deepEqual(log.slice(2), ["persist", { tool: "codex", enabled: true }]);
  assert.equal(await menu("claude", true), "changed");
  assert.deepEqual(log.at(-1), { tool: "claude", enabled: true });
  assert.equal(process.env.ATLAS_CLAUDE, "1");
  assert.equal(await request(event, "claude-connect"), "current");
  assert.equal(await request(event, "codex-disconnect"), "changed");
  assert.equal(process.env.ATLAS_CODEX_BIN, undefined);
  assert.equal(process.env.ATLAS_CLAUDE, "1");
  assert.equal(log.at(-3).message, "Disconnect Codex?");
  assert.deepEqual(log.at(-1), { tool: "codex", enabled: false });
  assert.equal(log.filter((v) => v === "pick").length, 1);
  assert.equal(log.filter((v) => v === "persist").length, 3);
  assert.equal(await menu("claude", false), "changed");
  assert.equal(process.env.ATLAS_CLAUDE, undefined);
});

test("reject renderer paths, subframes, other origins and background requests", async (t) => {
  const { request, event, file, log, frame, win } = await fixture(t);
  for (const args of [
    [],
    [true],
    [file],
    ["codex-connect", file],
    ["codex-find", file],
    [["codex-connect"]],
    ["claude"],
    ["connect"],
    ["claude-connect\n"],
  ])
    assert.equal(await request(event, ...args), "unavailable");
  for (const source of [
    null,
    {},
    { ...event, sender: {} },
    { ...event, senderFrame: null },
    { ...event, senderFrame: { ...frame } },
  ])
    assert.equal(await request(source, "codex-connect"), "unavailable");
  for (const url of ["https://atlas.invalid.example/", home + "?a", home + "api/companies", "file:///tmp/"]) {
    frame.url = url;
    assert.equal(await request(event, "codex-connect"), "unavailable");
  }
  frame.url = home + "LOCAL/workspace/home#usage";
  win.isFocused = () => false;
  assert.equal(await request(event, "codex-connect"), "unavailable");
  assert.deepEqual(log, []);
});

test("invalid executables, canceled prompts, error text and unconfirmed changes never reach settings", async (t) => {
  const state = await fixture(t);
  const { request, event, file, log, temp } = state;
  const dir = join(temp, "directory", commandName);
  await mkdir(dir, { recursive: true });
  for (const paths of [
    [],
    [file, file],
    [file + ".cmd"],
    ["codex"],
    [dir],
    [join(temp, "\u202edirectory", commandName)],
    [join(temp, "missing", commandName)],
  ]) {
    state.choose = async () => picked(...paths);
    assert.equal(await request(event, "codex-connect"), "invalid");
  }
  state.choose = async () => canceled;
  assert.equal(await request(event, "codex-connect"), "canceled");
  assert(log.every((v) => v === "pick"));
  state.choose = async () => picked(file);
  state.answer = async () => ({ response: 1 });
  assert.equal(await request(event, "codex-connect"), "canceled");
  state.answer = async () => {
    throw Error(temp);
  };
  assert.equal(await request(event, "claude-connect"), "unavailable");
  state.answer = async () => {
    await unlink(file);
    return { response: 0 };
  };
  assert.equal(await request(event, "codex-connect"), "invalid");
  assert.equal(log.includes("persist"), false);
  assert.equal(process.env.ATLAS_CODEX_BIN, undefined);
});

test("one native prompt at a time, invalidated by navigation, replacing a frame or closing the window", async (t) => {
  for (const phase of ["choose", "answer", "discover"]) {
    for (const invalidate of [
      (s) => (s.frame.url += "/other"),
      (s) => (s.win.isDestroyed = () => true),
      (s) => (s.win.webContents.mainFrame = { ...s.frame }),
    ]) {
      const state = await fixture(t);
      let resolve;
      const entered = Promise.withResolvers();
      state[phase] = () => new Promise((r) => {
        resolve = r;
        entered.resolve();
      });
      const pending = state.request(state.event, phase === "discover" ? "codex-find" : "codex-connect");
      await entered.promise;
      assert.equal(await state.menu("claude", true), "busy");
      assert.equal(await state.request(state.event, "codex-connect"), "busy");
      invalidate(state);
      resolve(phase === "choose" ? picked(state.file) : { response: 0 });
      assert.equal(await pending, "unavailable");
      assert(!state.log.includes("persist"));
    }
  }
});

test("write errors leave the current reader enabled and never reveal paths", async (t) => {
  const state = await fixture(t);
  process.env.ATLAS_CODEX_BIN = state.file;
  state.persist = () => {
    throw Error(state.file);
  };
  assert.equal(await state.menu("codex", false), "unavailable");
  assert.equal(process.env.ATLAS_CODEX_BIN, state.file);
  assert.equal(state.log.at(-1), "persist");
});

test("quota preload consumes a fresh trusted gesture, filters change events and unsubscribes", async () => {
  const calls = [],
    listeners = {},
    messages = {};
  const window = { addEventListener: (name, fn) => (listeners[name] = fn) };
  window.top = window;
  const document = { hasFocus: () => true, documentElement: { hasAttribute: () => false } };
  const navigator = { userActivation: { isActive: true } };
  runInNewContext(preload, {
    window,
    document,
    navigator,
    location: new URL(home),
    setTimeout,
    require: () => ({
      contextBridge: { exposeInMainWorld: (k, v) => (window[k] = v) },
      ipcRenderer: { on: (k, f) => (messages[k] = f), invoke: async (...a) => calls.push(a) },
    }),
  });
  const { change, subscribe } = window.atlasQuota;
  const click = (key = "codex-connect", trusted = true) =>
    listeners.click({
      isTrusted: trusted,
      target: { closest: (k) => (k.includes("quota") ? { dataset: { atlasQuotaAccess: key } } : null) },
    });
  await change();
  click("codex-connect", false);
  await change();
  click();
  await change("codex-connect");
  click("no-tool");
  await change();
  click();
  await new Promise((r) => setTimeout(r, 10));
  await change();
  navigator.userActivation.isActive = false;
  click();
  await change();
  navigator.userActivation.isActive = true;
  document.documentElement.hasAttribute = () => true;
  click();
  await change();
  document.documentElement.hasAttribute = () => false;
  assert.deepEqual(calls, []);
  click("claude-connect");
  await change();
  await change();
  assert.deepEqual(calls, [["atlas-quota-access", "claude-connect"]]);
  click("codex-find");
  await change();
  await change();
  assert.deepEqual(calls.slice(1), [["atlas-quota-access", "codex-find"]]);
  const events = [];
  const announce = messages["atlas-quota-changed"];
  announce({ secret: 1 }, "claude", true);
  const off = subscribe((...args) => events.push(args));
  announce({ secret: 1 }, "other", true);
  announce({}, "claude", "true");
  announce({}, "claude", false);
  off();
  announce({}, "claude", true);
  assert.deepEqual(events, [
    ["claude", true],
    ["claude", false],
  ]);
});

test(
  "disconnect cancels in-flight Codex readings and clears the 30-second cache even at the same path",
  { skip: process.platform === "win32" },
  async (t) => {
    const { file, temp } = await fixture(t);
    process.env.ATLAS_CODEX_BIN = file;
    process.env.ATLAS_CLI_PATH = process.env.PATH;
    process.env.ATLAS_USER_HOME = temp;
    const cli = (used) => `#!/usr/bin/env node
const input=require("node:readline").createInterface({input:process.stdin});
input.on("line",line=>{
  const {id}=JSON.parse(line);
  if(id===1) console.log(JSON.stringify({id,result:{}}));
  if(id===2) {
    if(${used}<0) return;
    console.log(JSON.stringify({id,result:{rateLimits:{limitId:"codex",primary:{windowDurationMins:300,resetsAt:Math.round(Date.now()/1000)+3600,usedPercent:${used}}}}}));
  }
});`;
    await writeFile(join(temp, "package.json"), '{"type":"commonjs"}');
    await writeFile(file, cli(-1));
    const pending = quota();
    resetQuota();
    assert.deepEqual(await pending, { status: "off" });
    await writeFile(file, cli(15));
    assert.equal((await quota()).windows[0].used, 15);
    await writeFile(file, cli(55));
    assert.equal((await quota()).windows[0].used, 15);
    resetQuota();
    assert.equal((await quota()).windows[0].used, 55);
  },
);

test("search is bounded and ignores relative paths, shell wrappers and UNC locations", () => {
  const linux = codexLocations({ ATLAS_USER_HOME: "/test", PATH: ":bin:/opt/tools:/opt/tools:/bad\npath" }, false);
  assert.deepEqual(linux.slice(0, 2), ["/opt/tools/codex", "/test/.local/bin/codex"]);
  assert(!linux.some((v) => v.includes("bad") || !v.startsWith("/")));
  assert(codexLocations({ PATH: "/a:".repeat(64) + "/late" }, false).every((v) => !v.includes("late")));
  const env = {
    PATH: "bin;C:\\Tools;C:\\tools;\\\\host\\share;C:Other;\\Root;C:\\bad\u202e",
    APPDATA: "C:\\Test\\Roaming",
  };
  for (const arch of ["x64", "arm64"]) {
    const windows = codexLocations(env, true, arch);
    assert.equal(windows.filter((v) => /tools/i.test(v)).length, 1);
    assert(windows.every((v) => /^C:\\(tools|test)\\/i.test(v) && v.endsWith("\\codex.exe")));
    assert(windows.some((v) => v.includes("codex-win32-" + arch)));
  }
});

test("discovery is opt-in, skips invalid candidates and allows choosing a different installation", async (t) => {
  const state = await fixture(t);
  const { event, request, file, temp, log } = state;
  state.discover = () => findCodex([file + ".cmd", temp, join(temp, "invalid", commandName)]);
  assert.equal(await request(event, "codex-find"), "missing");
  assert.deepEqual(log, []);
  const other = join(temp, "other", commandName);
  await mkdir(join(temp, "other"));
  await writeFile(other, "unused", { mode: 0o700 });
  state.discover = () => findCodex([file, file, other]);
  state.answer = async () => ({ response: log.at(-1).cancelId });
  assert.equal(await request(event, "codex-find"), "canceled");
  assert.equal(process.env.ATLAS_CODEX_BIN, undefined);
  assert.equal(log[0].defaultId, 2);
  assert(log[0].detail.includes(file));
  state.answer = async () => ({ response: log.at(-1).buttons.includes("Next installation") ? 1 : 0 });
  assert.equal(await request(event, "codex-find"), "changed");
  assert.equal(process.env.ATLAS_CODEX_BIN, other);
  assert.equal(log.includes("pick"), false);
  assert.equal(await request(event, "codex-find"), "current");
});

test("discovery shows the resolved target, deduplicates links and rejects a swap during review", {
  skip: process.platform === "win32",
}, async (t) => {
  const state = await fixture(t);
  const { file, temp, event, request, log } = state;
  const target = join(temp, "codex.js");
  await writeFile(target, "", { mode: 0o700 });
  await unlink(file);
  await symlink(target, file);
  const link = join(temp, "bin", "codex");
  await mkdir(join(temp, "bin"));
  await symlink(file, link);
  state.discover = () => findCodex([file, link]);
  state.answer = async () => {
    await unlink(file);
    await writeFile(file, "", { mode: 0o700 });
    return { response: 0 };
  };
  assert.equal(await request(event, "codex-find"), "invalid");
  assert(log[0].detail.includes(target));
  assert.deepEqual(log[0].buttons, ["Connect", "Cancel"]);
  assert(!log.includes("persist"));
});

test("a missing executable gives a private launch hint", async (t) => {
  const { file } = await fixture(t);
  process.env.ATLAS_CODEX_BIN = file;
  await unlink(file);
  assert.deepEqual(await quota(), { status: "unavailable", reason: "launch" });
});

test("Linux discovery skips non-executable files and limits the native review to four matches", {
  skip: process.platform === "win32",
}, async (t) => {
  const { temp } = await fixture(t);
  const files = [];
  for (let i = 0; i < 6; i++) {
    const dir = join(temp, String(i));
    await mkdir(dir);
    const file = join(dir, "codex");
    await writeFile(file, "#!/bin/sh\nexit 1\n", { mode: i === 0 ? 0o600 : 0o700 });
    files.push(file);
  }
  assert.deepEqual((await findCodex(files)).map((item) => item.file), files.slice(1, 5));
});
