const { chromium, firefox, webkit, expect } = require("@playwright/test");
const engine = process.env.ATLAS_QA_BROWSER || "chromium";
if (!["chromium", "firefox", "webkit"].includes(engine)) throw Error("Unsupported browser");
const { spawn } = require("node:child_process");
const { basename, resolve, join } = require("node:path");
const { mkdtempSync, writeFileSync, rmSync, mkdirSync } = require("node:fs");
const { pathToFileURL } = require("node:url");
const { tmpdir } = require("node:os");
const { once } = require("node:events");
const assert = require("node:assert/strict");
const http = require("node:http");
const live = process.argv.includes("--live");
const name = basename(process.argv[1], ".cjs");
const scratch = mkdtempSync(join(tmpdir(), "atlas-browser-"));
const evidence = process.env.ATLAS_QA_EVIDENCE ? join(process.env.ATLAS_QA_EVIDENCE, name) : scratch;
mkdirSync(evidence, { recursive: true });
const preload = (file) => "--import=" + pathToFileURL(join(__dirname, file)).href;
const save = (file, data) => writeFileSync(join(evidence, basename(file)), JSON.stringify(data, null, 2));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true, maxRetries: 2 }));

async function run(f, options = {}) {
  const root = options.linuxHome ? join(scratch, ".atlas-local") : mkdtempSync(join(scratch, "profile-"));
  if (options.linuxHome) mkdirSync(root, { mode: 0o700 });
  const listener = http.createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port;
  await new Promise((done) => listener.close(done));
  const url = "http://127.0.0.1:" + port;
  const post = async (path, data, status = 200) => {
    const r = await fetch(url + path, {
      method: "POST",
      body: JSON.stringify(data),
      headers: { "Content-Type": "application/json", Origin: url, "X-Atlas-Client": require("../package.json").version },
    });
    const reply = await r.json();
    assert.equal(r.status, status, path + " " + (reply.error || ""));
    return reply;
  };
  const get = async (path) => (await fetch(url + path)).json();
  let server, b;
  async function start(serverPath) {
    // The local service never inherits a provider token, product workspace or home directory.
    const env = {
      PATH: process.env.PATH,
      HOME: root,
      USERPROFILE: root,
      TEMP: scratch,
      TMP: scratch,
      TMPDIR: scratch,
      SystemRoot: process.env.SystemRoot,
      ATLAS_PORT: String(port),
      ...options.env,
    };
    if (!live && !env.NODE_OPTIONS) env.NODE_OPTIONS = preload("public-fixtures.mjs");
    server = spawn(process.execPath, [serverPath || resolve(__dirname, "..", "dist/server.mjs")], {
      cwd: root,
      env,
      stdio: ["ignore", "pipe", "inherit"],
    });
    const out = await Promise.race([once(server.stdout, "data"), once(server, "exit")]);
    assert(String(out[0]).includes("Atlas is ready"), String(out));
  }
  async function stop() {
    if (server?.exitCode === null && server.signalCode === null) {
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
  }
  try {
    await start(options.initialServer);
    const starter = options.starter || "full";
    const companyId = options.empty
      ? null
      : (await post("/api/workspace/setup", { name: options.name ?? "Atlas test", starter }, 201)).companyId;
    const ep = (kind) => "/api/workspace/atlas/owner/" + kind + "/" + companyId;
    b = await { chromium, firefox, webkit }[engine].launch({ headless: !options.headed });
    const ctx = await b.newContext({
      viewport: options.viewport || { width: 1440, height: 940 },
      timezoneId: options.timezoneId || "Europe/Amsterdam",
      hasTouch: !!options.touch,
      reducedMotion: options.motion || "reduce",
      locale: "en-GB",
    });
    const p = await ctx.newPage();
    p.setDefaultTimeout(12500);
    const issues = [];
    p.on("pageerror", (err) => {
      console.log("Page error", err.message);
      issues.push(err.message);
    });
    const button = (name) => p.getByRole("button", { name, exact: true });
    const label = (name) => p.getByLabel(name, { exact: true });
    const shot = async (n) => p.screenshot({ path: join(evidence, basename(n) + ".png") });
    const ready = async () => p.locator("#atlas-launch").waitFor({ state: "hidden", timeout: 17000 });
    const visit = async (path = "/") => {
      await p.goto(url + path);
      await ready();
    };
    const restart = async () => {
      await stop();
      await start();
    };
    try {
      await f({
        p,
        b,
        url,
        get,
        post,
        ep,
        root,
        starter,
        companyId,
        visit,
        ready,
        button,
        label,
        shot,
        start,
        stop,
        restart,
        issues,
      });
    } catch (e) {
      await shot("failed").catch(() => {});
      throw e;
    }
    assert.deepEqual(issues, []);
  } finally {
    await b?.close();
    await stop();
  }
}
module.exports = { run, assert, expect, save, scratch, live, preload };
