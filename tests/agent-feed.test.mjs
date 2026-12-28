import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFile, mkdir, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";

const { readAgent } = await moduleAt("src/integrations/agent.ts");
const { connectionInfo } = await moduleAt("src/shared/connections.ts");
const at = new Date().toISOString();
const config = {
  id: randomUUID(),
  label: "Builder",
  source: "agentFeed",
  target: "test-bot",
  enabled: true,
  minutes: 5,
  history: true,
};
const sample = {
  id: "sensitive",
  session: "private",
  at,
  total: 58,
  input: 48,
  output: 10,
  calls: 1,
  tools: 4,
  provider: "Provider",
  job: "alpha",
  project: "Dashboard",
  usd: 0.11,
  basis: "billed",
};
const data = {
  version: 1,
  agent: "Development",
  at,
  status: "Idle",
  active: 0,
  jobs: [
    {
      id: "alpha",
      name: "Audit",
      enabled: true,
      schedule: "Friday",
      last: at,
      next: null,
      status: "success",
    },
  ],
  usage: [sample],
  tasks: [{ id: "one", title: "Confirm results", priority: "high" }],
  reports: [
    { project: "Dashboard", observedAt: at, percent: 70, summary: "Completed", evidence: ["Build passed"] },
  ],
};
test("accepts only validated local records, protects identifiers and scopes data by feed", () => {
  const output = readAgent(config, data);
  assert(!JSON.stringify(output).includes("private"));
  assert.equal(output.usage[0].jobId, config.id + ":" + output.jobs[0].id);
  assert.equal(output.usage[0].total, 58);
  assert.equal(output.usage[0].cost, 0.11);
  assert.equal(output.items[0].priority, "high");
  assert.equal(output.reports[0].agent, data.agent);
  const two = readAgent({ ...config, target: "beta" }, data);
  assert.notEqual(two.usage[0].id, output.usage[0].id);
  assert.notEqual(two.usage[0].session, output.usage[0].session);
  for (const target of [
    "",
    "..",
    "../../etc",
    "X:abs",
    "com1",
    "nul",
    "con",
    "Space name",
    "test.json",
    "x?",
  ]) {
    assert.equal(connectionInfo.safeParse({ ...config, target }).success, false);
  }
  for (const change of [
    { at: "2099-12-17T10:00:00Z" },
    { token: "sensitive" },
    { tasks: [...data.tasks, ...data.tasks] },
    { usage: [sample, sample] },
    { jobs: [] },
    { usage: [{ ...sample, basis: undefined }] },
    { usage: [{ ...sample, tools: -1 }] },
    { usage: [{ ...sample, output: 99 }] },
    { usage: [{ ...sample, request: "private" }] },
    { tasks: [{ ...data.tasks[0], url: "https://private" }] },
  ]) {
    assert.throws(() => readAgent(config, { ...data, ...change }));
  }
});

test("reads task suggestions and reports without applying them, reopens from disk and survives malformed refresh", async (t) => {
  const { root, send, restart } = await isolated(t);
  const old = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = root;
  t.after(() => {
    if (old) process.env.ATLAS_USER_HOME = old;
    else delete process.env.ATLAS_USER_HOME;
  });
  await mkdir(join(root, ".atlas-agents"));
  const file = join(root, ".atlas-agents", "test-bot.json");
  await writeFile(file, JSON.stringify(data));
  const open = () => send("connections", { action: "connect", config });
  const refresh = () => send("connections", { action: "refresh", id: config.id, force: true });
  const result = (await open()).sources[0];
  assert.equal(result.error, null);
  assert.equal(result.observations[0].result, "success");
  assert.deepEqual((await send("todos")).items, []);
  assert.equal((await send("todos")).reports?.length ?? 0, 0);
  assert.equal(await readFile(file, "utf8"), JSON.stringify(data));
  await restart();
  assert.equal((await send("connections")).sources[0].data, null);
  const last = (await refresh()).sources[0];
  assert.equal(last.data.jobs.length, 1);
  await writeFile(file, "broken");
  await new Promise((resolve) => setTimeout(resolve, 1030));
  const failed = (await refresh()).sources[0];
  assert(failed.error && failed.data.usage.length === 1 && failed.updated === last.updated);
  assert.equal(failed.observations.length, 1);
  assert.equal((await send("connections", { action: "remove", id: config.id })).sources.length, 0);
  assert.equal(await readFile(file, "utf8"), "broken");
});
