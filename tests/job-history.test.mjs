import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { readFile, rename } from "node:fs/promises";
import { isolated } from "./local.mjs";
import { makeHermesHistory } from "./hermes-history-fixture.mjs";
import { moduleAt } from "./modules.mjs";

const { getJobs, actionable, observedRuns, runStats, duration, agentDirectory } =
  await moduleAt("src/studio/operations.ts");

test("Hermes history is opt-in, metadata-only, distinct from delivery, and never double counted", async (t) => {
  const { root, send, restart, companyId } = await isolated(t);
  const old = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = root;
  t.after(() => {
    if (old) process.env.ATLAS_USER_HOME = old;
    else delete process.env.ATLAS_USER_HOME;
  });
  const file = await makeHermesHistory(root);
  const before = await readFile(file);
  const config = {
    id: randomUUID(),
    target: "",
    source: "hermes",
    label: "Agent",
    enabled: true,
    minutes: 0,
    history: true,
  };
  const command = async (c) => (await send("connections", c)).sources[0];
  const initial = await command({ action: "connect", config });
  assert.equal(initial.error, null);
  assert.equal(initial.data.runLog, undefined);
  assert.equal(initial.data.jobs[0].schedule, "Daily");
  assert.equal(initial.data.jobs[0].notice, "delivery-failed");
  assert.equal(initial.data.jobs[0].status, "success");
  assert.equal(initial.data.jobs[2].status, "unknown");
  assert.equal(initial.data.jobs[2].notice, "configuration");
  const next = await command({ action: "edit", config: { ...config, executionLog: true } });
  assert.equal(next.error, null);
  const { runLog } = next.data;
  assert.equal(runLog.length, 5);
  assert.deepEqual(
    runLog.map((x) => x.result),
    ["success", "failed", "skipped", "skipped", "unknown"],
  );
  assert.deepEqual(
    runLog.map((x) => x.durationMs),
    [35000, 25000, undefined, undefined, undefined],
  );
  assert.equal(next.data.jobs[4].status, "running");
  const sources = { sources: [next] };
  const jobs = getJobs(undefined, sources);
  assert.equal(jobs.filter(actionable).length, 2);
  assert(!actionable(jobs.find((j) => j.name === "Dormant")));
  assert(!actionable({ ...jobs[0], unavailable: true }));
  assert(!actionable({ ...jobs[0], completed: true }));
  const interrupted = getJobs(undefined, { sources: [{ ...next, error: "Offline" }] });
  assert.equal(interrupted.length, jobs.length);
  assert(interrupted.every((j) => j.unavailable && j.enabled === null && j.next === null));
  assert.equal(interrupted.filter(actionable).length, 0);
  assert.equal(runStats(interrupted.find((j) => j.name === "Daily checks")).total, 2);
  const daily = jobs.find((j) => j.name === "Daily checks");
  const { total, passed, rate, average, lastSuccess } = runStats(daily);
  assert.deepEqual([total, passed, rate, average, lastSuccess], [2, 1, 50, 30000, runLog[0].at]);
  assert.equal(observedRuns(sources).filter((r) => r.name === daily.name).length, 5);
  assert.doesNotMatch(JSON.stringify(next), /never-send/);
  const raw = await readFile(join(root, companyId, "connections.json"), "utf8");
  assert.doesNotMatch(raw, /never-send|Daily checks|durationMs|runLog/);
  assert.deepEqual(await readFile(file), before);
  await restart();
  assert.equal((await command()).data, null);
  await rename(file, file + ".away");
  const fallback = await command({ action: "refresh", id: config.id, force: true });
  assert.equal(fallback.error, null);
  assert(fallback.data.warnings.some((w) => /Execution history unavailable/.test(w)));
  await send(
    "connections",
    { action: "connect", config: { ...config, source: "openclaw", executionLog: true } },
    400,
  );
});

test("recorded jobs join exact agent and project names, preserving duration precision", () => {
  const at = "2026-03-01T04:05:00Z";
  const plan = {
    jobs: [
      {
        data: {
          id: "job",
          title: "Test",
          agent: "Dev",
          enabled: true,
          project: "UI",
          history: [
            { result: "success", at, durationMs: 60000 },
            { result: "skipped", at, durationMs: 1 },
            { result: "failed", at, durationMs: 120000 },
          ],
        },
      },
    ],
    agents: [{ data: { title: "Dev" } }, { data: { title: "dev" } }],
  };
  const jobs = getJobs(plan);
  assert.equal(runStats(jobs[0]).average, 90000);
  assert.equal(duration(90000), "1m 30s");
  assert.equal(duration(120), "120 ms");
  const agents = agentDirectory(plan, undefined, [{ agent: "Dev", jobId: "job", at, total: 123 }], []);
  assert.equal(agents.length, 2);
  assert.equal(agents[0].jobs.length, 1);
  assert.deepEqual(agents[0].projects, ["UI"]);
  assert.equal(agents[0].tokens, 123);
  assert.equal(agents[1].jobs.length, 0);
});
