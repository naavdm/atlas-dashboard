import pkg from "../package.json" with { type: "json" };
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, stat, writeFile, readFile } from "node:fs/promises";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

test(
  "opt-in Claude Code bridge filters status data and handles missing and expired limits",
  { skip: process.platform === "win32", timeout: 30000 },
  async (t) => {
    const home = await mkdtemp(join(tmpdir(), "atlas-claude-"));
    const file = join(home, ".atlas-local", "claude-quota.json");
    const socket = createServer().listen(0, "127.0.0.1");
    await once(socket, "listening");
    const port = String(socket.address().port);
    await new Promise((resolve) => socket.close(resolve));
    const origin = "http://127.0.0.1:" + port;
    const env = { HOME: home, PATH: process.env.PATH, ATLAS_PORT: port };
    let server;
    async function stop() {
      if (!server || server.exitCode !== null || server.signalCode !== null) return;
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
    async function start(...args) {
      await stop();
      server = spawn("./atlas", ["--no-open", ...args], { env, stdio: ["ignore", "pipe", "inherit"] });
      const [line] = await Promise.race([once(server.stdout, "data"), once(server, "exit")]);
      assert.match(String(line), /Atlas is ready/);
    }
    t.after(async () => {
      await stop();
      await rm(home, { recursive: true, force: true });
    });
    const setup = spawnSync("./atlas", ["--claude-setup"], { env, encoding: "utf8" });
    assert.equal(setup.status, 0);
    const { statusLine } = JSON.parse(setup.stdout);
    assert.equal(statusLine.type, "command");
    const report = (payload, quiet = false) =>
      spawnSync("/bin/sh", ["-c", statusLine.command + (quiet ? " --quiet" : "")], {
        env,
        cwd: home,
        encoding: "utf8",
        input: JSON.stringify(payload),
      });
    await start("--claude");
    const { companyId } = await (
      await fetch(origin + "/api/workspace/setup", {
        method: "POST",
        headers: { Origin: origin, "X-Atlas-Client": pkg.version, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Sample", starter: "overview" }),
      })
    ).json();
    const base = origin + "/api/workspace/atlas/owner/";
    const prepare = (id, site) => fetch(base + "claude-setup/" + id, {
      method: "POST",
      headers: { Origin: site, "X-Atlas-Client": pkg.version, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "prepare" }),
    });
    assert.equal((await prepare(companyId + "-other", origin)).status, 404);
    assert.equal((await prepare(companyId, "https://example.invalid")).status, 403);
    const prepared = await (await prepare(companyId, origin)).json();
    assert.equal(prepared.status, "new");
    assert.equal(prepared.command, statusLine.command);
    await assert.rejects(readFile(join(home, ".claude/settings.json")), { code: "ENOENT" });
    const url = base + "claude-quota/" + companyId;
    const get = async () => (await fetch(url)).json();
    assert.deepEqual((await (await fetch(origin + "/api/companies")).json())[0].quotaSources, {
      codex: false,
      claude: true,
    });
    assert.equal((await fetch(url + "-other")).status, 404);
    assert.equal((await fetch(url, { headers: { Origin: "https://example.invalid" } })).status, 403);
    assert.equal((await fetch(origin + "/claude-quota.json")).status, 404);
    assert.equal((await get()).status, "waiting");
    assert.equal(report({ context_window: { used_percentage: 89 } }).status, 0);
    await assert.rejects(readFile(file), { code: "ENOENT" });
    const context = async () => await (await fetch(base + "claude-context/" + companyId)).json();
    assert.equal((await context()).status, "waiting");
    const capture = (used) =>
      spawnSync("/bin/sh", ["-c", statusLine.command + " --context --quiet"], {
        env,
        cwd: home,
        encoding: "utf8",
        input: JSON.stringify({
          session_id: "private",
          model: { id: "private" },
          context_window: { used_percentage: used, context_window_size: 100000, total_input_tokens: 1000 },
        }),
      });
    assert.equal(capture(102).status, 0);
    assert.equal((await context()).status, "waiting");
    const check = capture(42);
    assert.equal(check.status, 0);
    assert.equal(check.stdout, "");
    const data = await context();
    assert.deepEqual(data, { status: "ready", at: data.at, capacity: 100000, used: 42 });
    assert.equal((await get()).status, "waiting");
    await start();
    assert.equal((await context()).status, "off");
    await start("--claude");
    assert.deepEqual(await context(), data);
    const resets_at = Math.floor(Date.now() / 1000) + 3600;
    const five_hour = { used_percentage: 18.5, resets_at };
    const seven_day = { used_percentage: 0, resets_at: resets_at + 86400 };
    const result = report({
      session_id: "private",
      transcript_path: "private",
      rate_limits: { five_hour, seven_day, spend_limit: { used_usd: 191 } },
    });
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Week 100% left · 5h 81.5% left/);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    const saved = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual(saved, {
      at: saved.at,
      windows: [
        { minutes: 10080, reset: seven_day.resets_at * 1000, used: 0 },
        { minutes: 300, reset: resets_at * 1000, used: 18.5 },
      ],
    });
    assert.deepEqual(await get(), { ...saved, status: "ready" });
    assert.equal((await (await fetch(base + "quota/" + companyId)).json()).status, "off");
    report({
      rate_limits: {
        five_hour: { used_percentage: 101, resets_at },
        seven_day: { used_percentage: 4, resets_at: 1 },
      },
    });
    assert.deepEqual(await get(), { ...saved, status: "ready" });
    const small = report({
      rate_limits: {
        five_hour: { ...five_hour, used_percentage: 99.98 },
        seven_day: { ...seven_day, used_percentage: 0.02 },
      },
    });
    assert.match(small.stdout, /Week >99.9% left · 5h <0.1% left/);
    const single = report({ rate_limits: { five_hour } }, true);
    assert.equal(single.status, 0);
    assert.equal(single.stdout, "");
    assert.deepEqual((await get()).windows, [saved.windows[1]]);
    await start();
    assert.equal((await get()).status, "off");
    await start("--claude");
    await writeFile(file, JSON.stringify({ at: 1, windows: [{ minutes: 300, reset: 2, used: 33 }] }));
    assert.equal((await get()).status, "waiting");
    await writeFile(file, JSON.stringify({ ...saved, session_id: "private" }));
    assert.deepEqual(await get(), { status: "unavailable" });
  },
);
