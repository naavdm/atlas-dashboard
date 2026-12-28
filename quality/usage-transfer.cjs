// Real browser against a disposable, loopback-only server. No user files or network accounts.
const { run, assert, expect, scratch, save } = require("./harness.cjs");
const { join } = require("node:path");
const { writeFileSync, mkdirSync, appendFileSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const home = join(scratch, "fixture");
const now = Date.now() - 400000;
const phone = process.env.ATLAS_QA_PHONE === "1";
const secret = "synthetic-" + crypto.randomUUID();
const dir = join(home, ".claude", "projects", "sample");
mkdirSync(dir, { recursive: true });
const rows = 10000,
  dbRows = 3000;
function entry(i, extra = 0) {
  const cwd =
    "/source/" +
    secret +
    "/" +
    Array.from({ length: 6 }, (_, n) => "level" + n).join("/") +
    "/demo" +
    (i % 6);
  return JSON.stringify({
    type: "assistant",
    sessionId: secret + "-thread-" + Math.floor(i / 16),
    timestamp: new Date(now - (rows - i) * 24000).toISOString(),
    cwd,
    message: {
      id: secret + "-msg-" + i,
      role: "assistant",
      content: secret,
      model: "model-" + (i % 5),
      usage: {
        input_tokens: 1000,
        output_tokens: 30 + extra,
        cache_read_input_tokens: 20,
        cache_creation_input_tokens: 10,
      },
    },
  });
}
for (let part = 0; part < 2; part++) {
  const lines = [];
  for (let i = part; i < rows; i += 2) lines.push(entry(i));
  writeFileSync(join(dir, "thread" + part + ".jsonl"), lines.join("\n") + "\n");
}
for (const source of ["codex", "hermes"]) {
  const folder = join(home, "." + source);
  mkdirSync(folder, { recursive: true });
  const codex = source === "codex";
  const db = new DatabaseSync(join(folder, codex ? "state_5.sqlite" : "state.db"));
  db.exec(
    codex
      ? "CREATE TABLE threads(id TEXT PRIMARY KEY,model_provider,cwd,model,tokens_used,created_at,updated_at);"
      : "CREATE TABLE sessions(id TEXT PRIMARY KEY,input_tokens,output_tokens,started_at,ended_at,model,cwd);",
  );
  const add = db.prepare("INSERT INTO " + (codex ? "threads" : "sessions") + " VALUES (?,?,?,?,?,?,?)");
  db.exec("BEGIN");
  for (let i = 0; i < dbRows; i++) {
    const project = "/code/" + secret + "/" + (i % 12),
      model = "tool-" + (i % 4),
      id = secret + "-session" + i,
      at = Math.floor((now - 15000 * i) / 1000);
    if (codex) add.run(id, "Provider", project, model, 1234, at - 20, at);
    else add.run(id, 765, 32, at - 600, at, model, project);
  }
  db.exec("COMMIT");
  db.close();
}
const expected = 1060 * rows + dbRows * (1234 + 765 + 32);
const metrics = {};
run(
  async ({ p, visit, button, ready, post, ep }) => {
    p.setDefaultTimeout(30000);
    // Optional Chromium-only CPU test. Counts render-thread activity in
    // this page, not whole-machine CPU use or a physical phone.
    const cpu = Number(process.env.ATLAS_QA_CPU || 0);
    const cdp = cpu ? await p.context().newCDPSession(p) : null;
    if (cdp) {
      assert(Number.isInteger(cpu) && cpu >= 1 && cpu <= 6);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
      await cdp.send("Performance.enable");
    }
    await p.addInitScript(() => {
      self.logTimes = [];
      self.jsonTimes = [];
      self.snapshots = [];
      self.auditStart = 0;
      if (self.PerformanceObserver?.supportedEntryTypes?.includes("longtask"))
        new PerformanceObserver((list) => {
          for (const r of list.getEntries())
            self.logTimes.push([Math.round(r.startTime), Math.round(r.duration)]);
        }).observe({ type: "longtask", buffered: true });
      const old = Response.prototype.json;
      Response.prototype.json = async function (...args) {
        const start = performance.now();
        const value = await old.apply(this, args);
        if (this.url.includes("/connections/") && value?.sources) {
          self.jsonTimes.push(Math.round(performance.now() - start));
          self.snapshots.push(
            value.sources.map((s) => ({
              summary: s.usageSummary?.count ?? 0,
              compact: s.usageTable?.count ?? 0,
              raw: s.data?.usage.length ?? 0,
              patch:
                s.usagePatch?.order?.length ??
                s.usagePatch?.runs?.reduce((n, [, count]) => n + count, 0) ??
                0,
            })),
          );
        }
        return value;
      };
    });
    const commands = [],
      privateIds = [secret];
    for (const source of ["claude", "codex", "hermes"]) {
      const config = {
        id: crypto.randomUUID(),
        source,
        enabled: true,
        label: "Fixture " + source,
        minutes: 0,
        target: source === "codex" ? "cli" : "",
        pathMatching: true,
      };
      commands.push(config);
      const first = await post(ep("connections"), { action: "connect", config });
      assert.equal(first.sources.at(-1).error, null);
      assert(first.sources.at(-1).data.usage.length > 0);
      const { id, session } = first.sources.at(-1).data.usage[0];
      privateIds.push(id, session);
      assert(!JSON.stringify(first).includes(secret));
    }
    const measure = async (kind) => {
      const readings = await p.evaluate(async () => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const stats = {
          duration: Math.round(performance.now() - self.auditStart),
          long: self.PerformanceObserver?.supportedEntryTypes?.includes("longtask")
            ? self.logTimes.splice(0).map((x) => x[1])
            : null,
          MB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
          totalNodes: document.querySelectorAll("*").length,
          traffic: performance
            .getEntriesByType("resource")
            .filter((e) => e.name.includes("/connections/"))
            .map((e) => [e.transferSize, e.decodedBodySize, Math.round(e.duration)]),
          read: self.jsonTimes.splice(0),
          snapshots: self.snapshots.splice(0),
        };
        performance.clearResourceTimings();
        performance.clearMeasures();
        self.auditStart = performance.now();
        return stats;
      });
      metrics[kind] = readings;
      console.log("MEASURE", kind, JSON.stringify(readings));
    };
    const mark = async () =>
      await p.evaluate(() => {
        self.logTimes = [];
        self.jsonTimes = [];
        self.snapshots = [];
        performance.clearResourceTimings();
        performance.clearMeasures();
        self.auditStart = performance.now();
      });
    const assertUsage = async (extra = 0) => {
      await expect(p.locator(".st-stat").nth(1)).toContainText("16,000 records", { timeout: 30000 });
      await expect(p.locator(".st-stat").first()).toContainText(
        (expected + extra).toLocaleString("en-GB") + " total",
        { timeout: 30000 },
      );
    };
    const route = ep("connections");
    const posted = () => p.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith(route));
    const openHome = async () => {
      const [reply] = await Promise.all([
        p.waitForResponse((r) => r.request().method() === "GET" && r.url().endsWith(route)),
        visit("/#home"),
      ]);
      await reply.finished();
      await p.waitForFunction(() => self.snapshots.length > 0);
      await p.locator(".atlas-home").first().waitFor();
      await measure("home");
    };
    await openHome();
    const summary = metrics.home.snapshots.flat();
    assert.equal(
      summary.reduce((n, r) => n + r.summary, 0),
      rows + 2 * dbRows,
    );
    assert(!summary.some((r) => r.compact || r.raw || r.patch));
    assert(metrics.home.traffic.every(([, bytes]) => bytes < 8192));
    await mark();
    await visit("/#usage");
    await assertUsage();
    await measure("enterUsage");
    await p.reload();
    await ready();
    await assertUsage();
    await measure("cold");
    const history = metrics.cold.snapshots.flat();
    assert.equal(
      history.reduce((n, r) => n + r.compact, 0),
      rows + 2 * dbRows,
    );
    assert(!history.some((r) => r.raw));
    // Some browser engines don't report decodedBodySize. Assert counts
    // independently so an absent timing never substitutes for a real read.
    assert(metrics.cold.traffic.every(([, bytes]) => bytes < 2500000));
    const refresh = async (kind, extra) => {
      const details = p.locator("details.usage-sources");
      if (!(await details.evaluate((e) => e.open))) await details.locator("summary").click();
      const btn = button("Refresh Fixture claude");
      await mark();
      const [req] = await Promise.all([posted(), btn.click()]);
      await req.finished();
      await p.waitForFunction(
        () => !document.querySelector("button[aria-label='Refresh Fixture claude']").disabled,
      );
      await assertUsage(extra);
      await measure(kind);
    };
    await refresh("refresh1", 0);
    await p.waitForTimeout(1100);
    await refresh("refresh2", 0);
    appendFileSync(join(dir, "thread0.jsonl"), entry(10001, 13) + "\n");
    await p.waitForTimeout(1100);
    await refresh("append1", 13);
    assert(metrics.append1.snapshots.flat().some((r) => r.patch === rows && r.raw === 1));
    assert(metrics.append1.traffic.every(([, bytes]) => bytes < 8192));
    await p.waitForTimeout(1100);
    await refresh("appendWarm", 13);
    const groups = p.getByRole("group", { name: "Usage detail" });
    await mark();
    await groups.getByRole("button", { name: "Sessions", exact: true }).click();
    await p
      .getByRole("button", { name: /sessions left/ })
      .last()
      .waitFor();
    await measure("sessions");
    await mark();
    await groups.getByRole("button", { name: "Records", exact: true }).click();
    await measure("records");
    await mark();
    await expect(p.locator(".st-usage-grid")).toHaveCount(0);
    await p.locator(".usage-analysis>summary").click();
    await p.getByRole("slider", { name: "Recorded weekday and hour" }).waitFor();
    await measure("analysis");
    await mark();
    await visit("/#home");
    await p.locator(".atlas-home").first().waitFor();
    await measure("returnHome");
    await mark();
    await visit("/#usage");
    await assertUsage(13);
    await measure("returnUsage");
    assert(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));

    // Switching away to Integrations must use the summary even if a recent
    // detail view is cached. A change from a second tab must evict stale usage.
    await visit("/#integrations");
    await p.waitForTimeout(1100);
    const [change] = await Promise.all([posted(), button("Refresh Fixture claude").click()]);
    const report = await change.json();
    assert(report.sources.every((s) => !s.usageTable && !s.usagePatch && !s.data?.usage.length));
    assert.equal(report.sources[0].usageSummary.count, rows);
    assert(!JSON.stringify(report).includes(secret));
    await expect(button("Refresh Fixture claude")).toBeEnabled();

    const edit = async (enabled) => {
      const config = { ...commands[0], enabled };
      const result = await post(route, { action: "edit", config, ...(enabled && { verify: true }) });
      assert.equal(result.sources[0].error, null);
      assert.equal(result.sources[0].config.enabled, enabled);
      await visit("/#home");
      await p.locator(".atlas-home").first().waitFor();
      await visit("/#integrations");
      if (enabled) await button("Refresh Fixture claude").waitFor();
      else await button("Review paused source").waitFor();
      await visit("/#usage");
    };
    await edit(false);
    await expect(p.locator(".st-stat").nth(1)).toContainText("6,000 records");
    await expect(p.locator(".st-stat").first()).toContainText("6,093,000 total");
    await edit(true);
    await assertUsage(13);
    await p.addInitScript(() =>
      Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true }),
    );
    await p.reload();
    await ready();
    await assertUsage(13);
    const stored = await p.evaluate((ids) => {
      const storage = JSON.stringify([localStorage, sessionStorage]);
      return ids.some((value) => value && storage.includes(value));
    }, privateIds);
    assert.equal(stored, false);
    if (cdp) {
      const sample = async () =>
        Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
      const initial = await sample();
      await p.waitForTimeout(5000);
      const final = await sample();
      metrics.idle = {
        cpuRate: cpu,
        windowMs: Math.round(1000 * (final.Timestamp - initial.Timestamp)),
        taskMs: Math.round(1000 * (final.TaskDuration - initial.TaskDuration)),
        scriptMs: Math.round(1000 * (final.ScriptDuration - initial.ScriptDuration)),
        heapMB: Math.round(final.JSHeapUsedSize / 1048576),
      };
      console.log("MEASURE idle", JSON.stringify(metrics.idle));
      await cdp.detach();
    }
    save("performance.json", metrics);
    console.log("Home projection, mixed usage recovery, pause, re-enable and exact totals passed.");
  },
  {
    starter: "full",
    viewport: phone ? { width: 390, height: 844 } : undefined,
    touch: phone,
    env: { ATLAS_USER_HOME: home },
  },
).catch((e) => {
  console.error(e.message.slice(0, 800));
  process.exitCode = 1;
});
