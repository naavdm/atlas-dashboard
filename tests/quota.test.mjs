import pkg from "../package.json" with { type: "json" };
import { moduleAt } from "./modules.mjs";
const { cardIds, cards } = await moduleAt("src/shared/cards.ts");
const lane = (name) => cardIds.filter((id) => cards[id].lane === name);
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

// A disposable CLI fixture exercises the actual launcher, protocol and HTTP boundary.
const cli = `#!/usr/bin/env node
const fs = require("node:fs");
const rl = require("node:readline").createInterface({input:process.stdin});
let initialized = false;
if (process.argv[2] !== "app-server" || process.env.ATLAS_TEST_SECRET) process.exit(2);
rl.on("line", line => {
  const {method,id} = JSON.parse(line);
  if (method === "initialize") return console.log(JSON.stringify({id,result:{}}));
  if (method === "initialized") { initialized = true; return; }
  if (!initialized || method !== "account/rateLimits/read") process.exit(3);
  fs.appendFileSync(process.env.HOME + "/requests", "x");
  console.log(fs.readFileSync(process.env.HOME + "/response","utf8"));
});
`;

test(
  "Codex opt-in, quota privacy and beta.1 upgrade",
  { skip: process.platform === "win32", timeout: 30000 },
  async (t) => {
    const home = await mkdtemp(join(tmpdir(), "atlas-quota-"));
    // A project-local TMPDIR would otherwise inherit Atlas's ES module mode.
    await writeFile(join(home, "package.json"), '{"type":"commonjs"}');
    await writeFile(join(home, "codex"), cli, { mode: 0o700 });
    const socket = createServer().listen(0, "127.0.0.1");
    await once(socket, "listening");
    const port = String(socket.address().port);
    await new Promise((resolve) => socket.close(resolve));
    const origin = "http://127.0.0.1:" + port;
    let child;
    async function stop() {
      if (!child || child.exitCode !== null || child.signalCode !== null) return;
      const done = once(child, "exit");
      child.kill();
      await done;
    }
    t.after(async () => {
      await stop();
      await rm(home, { recursive: true, force: true });
    });
    async function start(result) {
      await stop();
      if (result) await writeFile(join(home, "response"), JSON.stringify({ id: 2, ...result }));
      child = spawn("./atlas", ["--no-open", ...(result ? ["--codex"] : [])], {
        env: {
          HOME: home,
          PATH: home + ":" + process.env.PATH,
          ATLAS_PORT: port,
          ATLAS_TEST_SECRET: "private",
        },
        stdio: ["ignore", "pipe", "inherit"],
      });
      const [line] = await Promise.race([once(child.stdout, "data"), once(child, "exit")]);
      assert.match(String(line), /Atlas is ready/);
    }
    await start();
    const post = (data) => ({
      method: "POST",
      headers: { Origin: origin, "X-Atlas-Client": pkg.version, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const { companyId } = await (
      await fetch(origin + "/api/workspace/setup", post({ name: "Sample", starter: "overview" }))
    ).json();
    const base = origin + "/api/workspace/atlas/owner/";
    const url = base + "quota/" + companyId;
    const get = async () => (await fetch(url)).json();
    assert.deepEqual(await get(), { status: "off" });
    assert.equal((await fetch(url, post({}))).status, 404);
    assert.equal((await fetch(url + "-other")).status, 404);
    assert.equal((await fetch(url, { headers: { Origin: "https://example.invalid" } })).status, 403);
    await assert.rejects(readFile(join(home, "requests")), { code: "ENOENT" });
    await stop();
    const file = join(home, ".atlas-local", companyId, "layouts.json");
    const previous = JSON.parse(await readFile(file, "utf8"));
    const layout = {
      lanes: { left: ["focus", "clock"], center: ["year", "deadline"], right: ["note"] },
      hidden: ["clock"],
      sizes: { year: "large" },
      settings: { note: ["mono"] },
    };
    const profiles = [
      "phonePortrait",
      "phoneLandscape",
      "tabletPortrait",
      "tabletLandscape",
      "monitor",
      "tv",
    ];
    previous.preferences = {
      layout,
      templates: [{ name: "Saved", layout }],
      screens: { mode: "auto", layouts: Object.fromEntries(profiles.map((k) => [k, layout])) },
    };
    await writeFile(file, JSON.stringify(previous));
    const reset = Math.floor(Date.now() / 1000) + 3600;
    const primary = { usedPercent: 100, windowDurationMins: 300, resetsAt: reset };
    const secondary = { ...primary, usedPercent: 0, windowDurationMins: 10080 };
    await start({
      result: {
        rateLimits: { limitId: "other" },
        rateLimitsByLimitId: { codex: { primary, secondary, credits: { balance: "private" } } },
      },
    });
    const { preferences } = await (await fetch(base + "home-layouts/" + companyId)).json();
    for (const card of [
      preferences.layout,
      preferences.templates[0].layout,
      ...Object.values(preferences.screens.layouts),
    ]) {
      assert.deepEqual(card.hidden, [
        "clock",
        "quota",
        "custom",
        "todos",
        "projects",
        "twin",
        "calendar",
        ...cardIds,
      ]);
      assert.deepEqual(card.lanes.left, ["quota", "focus", "clock", ...lane("left")]);
      assert.deepEqual(card.settings, layout.settings);
      assert.deepEqual(card.sizes, layout.sizes);
    }
    const [a, b] = await Promise.all([get(), get()]);
    assert.deepEqual(a, b);
    assert.deepEqual(a, {
      status: "ready",
      at: a.at,
      windows: [
        { used: 0, minutes: 10080, reset: reset * 1000 },
        { used: 100, minutes: 300, reset: reset * 1000 },
      ],
    });
    assert.equal(await readFile(join(home, "requests"), "utf8"), "x");
    await start({
      result: {
        rateLimits: { primary: { ...primary, usedPercent: 101 }, secondary: { ...secondary, resetsAt: 1 } },
      },
    });
    assert.deepEqual(await get(), { status: "unsupported" });
    await start({ result: { rateLimits: { primary } } });
    assert.equal((await get()).windows.length, 1);
    await start({ result: { rateLimits: { primary }, rateLimitsByLimitId: { other: { primary } } } });
    assert.deepEqual(await get(), { status: "unsupported" });
    await start({ result: { rateLimits: { primary, secondary: primary }, rateLimitsByLimitId: {} } });
    assert.equal((await get()).windows.length, 1);
    for (const other of [{ ...primary, usedPercent: 1 }, { ...primary, resetsAt: reset + 3600 }]) {
      await start({ result: { rateLimits: { primary, secondary: other } } });
      assert.deepEqual(await get(), { status: "unsupported" });
    }
    await start({ result: { rateLimits: { primary: { ...primary, windowDurationMins: 525601 } } } });
    assert.deepEqual(await get(), { status: "unsupported" });
    for (const error of [{ message: "Not logged in (private)" }, { code: 401, message: "private" }]) {
      await start({ error });
      assert.deepEqual(await get(), { status: "unavailable", reason: "login" });
    }
    await start({ error: { message: "private" } });
    assert.deepEqual(await get(), { status: "unavailable" });
  },
);

test("beta.1 layout imports keep quota hidden and exports never include readings", async () => {
  const { build } = await import("esbuild");
  const { outputFiles } = await build({
    entryPoints: ["src/components/home/home-templates.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
  });
  const layouts = await import(
    "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
  );
  const old = {
    format: "atlas-home-layout",
    version: 1,
    layout: {
      lanes: { left: ["focus", "clock"], center: ["year", "deadline"], right: ["note"] },
      hidden: [],
      sizes: { focus: "small" },
    },
  };
  const upgraded = layouts.importLayout(JSON.stringify(old));
  assert.deepEqual(upgraded.hidden, ["quota", "custom", "todos", "projects", "twin", "calendar", ...cardIds]);
  const beta2 = structuredClone(old);
  beta2.layout.lanes.left.unshift("quota");
  assert.deepEqual(layouts.importLayout(JSON.stringify(beta2)).hidden, [
    "custom",
    "todos",
    "projects",
    "twin",
    "calendar",
    ...cardIds,
  ]);
  const beta3 = structuredClone(beta2);
  beta3.layout.lanes.right.push("custom");
  const imported = layouts.importLayout(JSON.stringify(beta3));
  assert.deepEqual(imported.hidden, ["todos", "projects", "twin", "calendar", ...cardIds]);
  assert.deepEqual(imported.lanes.right, ["todos", "note", "custom", "calendar", ...lane("right")]);
  const beta4 = structuredClone(beta3);
  beta4.layout.lanes.right.unshift("todos");
  const latest = layouts.importLayout(JSON.stringify(beta4));
  assert.deepEqual(latest.hidden, ["projects", "twin", "calendar", ...cardIds]);
  assert.deepEqual(latest.lanes.right, [...beta4.layout.lanes.right, "calendar", ...lane("right")]);
  assert.deepEqual(latest.lanes.center, ["year", "deadline", "projects", "twin", ...lane("center")]);
  const previous = {
    ...beta4,
    layout: {
      ...beta4.layout,
      lanes: { ...beta4.layout.lanes, center: ["year", "deadline", "projects", "twin"] },
    },
  };
  const withCalendar = layouts.importLayout(JSON.stringify(previous));
  assert.deepEqual(withCalendar.hidden, ["calendar", ...cardIds]);
  assert.deepEqual(withCalendar.lanes.right, [...previous.layout.lanes.right, "calendar", ...lane("right")]);
  const text = layouts.exportLayout({
    ...upgraded,
    hidden: [],
    settings: { quota: ["used"] },
    quota: { used: 1234 },
  });
  assert.doesNotMatch(text, /used|1234|settings/);
  assert.deepEqual(layouts.importLayout(text), { ...upgraded, hidden: [] });
  old.layout.lanes.left = ["clock"];
  assert.throws(() => layouts.importLayout(JSON.stringify(old)), /Invalid layout/);
});
