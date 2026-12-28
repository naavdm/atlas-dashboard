import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID as uuid } from "node:crypto";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";

const { workChoices, reviewedWork } = await moduleAt("src/shared/day-sources.ts");
const { todoCommand } = await moduleAt("src/shared/todos.ts");
const day = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
const row = {
  id: "seed",
  title: "Verify project release",
  priority: "high",
  project: "Agent group",
  due: day,
  detail: "private details",
};
const config = () => ({
  id: uuid(),
  source: "agentFeed",
  target: "test",
  label: "Local tracker",
  minutes: 5,
  enabled: true,
});
const request = (fromTools) => ({
  action: "planDay",
  day,
  expectedRevision: 0,
  requestId: uuid(),
  project: "Atlas work",
  target: null,
  createProject: true,
  tasks: [],
  selected: [],
  priority: "low",
  fromTools,
});
const schedule = (rows) => ({ zone: "UTC", refresh: "auto", startHour: 8, endHour: 18, occupied: [], rows });
const block = { day, from: "10:00", until: "10:45" };
async function setup(t) {
  const { root, send, restart } = await isolated(t);
  const old = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = root;
  t.after(() => {
    if (old) process.env.ATLAS_USER_HOME = old;
    else delete process.env.ATLAS_USER_HOME;
  });
  const reader = config();
  const dir = join(root, ".atlas-agents");
  const file = join(dir, "test.json");
  await mkdir(dir);
  const update = (task, first = false) =>
    (async () => {
      await writeFile(
        file,
        JSON.stringify({
          version: 1,
          agent: "Local test",
          status: "Available",
          at: new Date().toISOString(),
          tasks: [task],
        }),
      );
      if (!first) {
        // The store coalesces forced refreshes for one second.
        const last = (await send("connections")).sources[0].checked;
        const wait = last + 1030 - Date.now();
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      }
      return send(
        "connections",
        first ? { action: "connect", config: reader } : { action: "refresh", id: reader.id, force: true },
      );
    })();
  const connections = await update(row, true);
  const options = workChoices(connections, []).options;
  assert.equal(options.size, 1, connections.sources[0].error);
  const pick = { id: uuid(), expected: [...options.values()][0].expected };
  return { send, restart, connections, pick, update, reader, file };
}

test("planned copies share one revision with a project, local tasks and checked calendar blocks", async (t) => {
  const { send, restart, pick, file, reader } = await setup(t);
  const before = await readFile(file, "utf-8");
  const cmd = {
    ...request([pick]),
    tasks: [{ title: "Write release notes", planned: true, dueDate: null, minutes: 15 }],
    schedule: schedule([{ id: pick.id, block }]),
  };
  const saved = await send("todos", cmd);
  assert.equal(saved.revision, 1);
  assert.deepEqual(
    saved.projects.map((p) => p.name),
    [cmd.project],
  );
  assert.equal(saved.items.length, 2);
  assert.equal(saved.items[0].meta.priority, "low");
  const copy = saved.items.find((t) => t.id === pick.id);
  assert.equal(copy.title, row.title);
  assert.equal(copy.dueDate, row.due);
  assert.equal(copy.project, cmd.project);
  assert.equal(copy.meta.priority, "high");
  assert.deepEqual(copy.meta.block, block);
  assert.equal(copy.meta.planned, day);
  assert.equal(copy.meta.description, "");
  assert.equal(copy.follow, undefined);
  assert.deepEqual(copy.external, pick.expected.external);
  assert(!JSON.stringify(saved).includes("private details"));
  assert.equal(await readFile(file, "utf-8"), before);
  await send(
    "todos",
    {
      ...request([{ ...pick, id: uuid() }]),
      project: cmd.project,
      createProject: false,
      expectedRevision: 1,
    },
    409,
  );
  await send("connections", { action: "remove", id: reader.id });
  await restart();
  assert.deepEqual(await send("todos", cmd), saved);
  assert.deepEqual(await send("todos"), saved);
});

test("incomplete, stale, invalid and conflicting plans never write part of the project", async (t) => {
  const { send, pick, update, reader } = await setup(t);
  const start = await send("todos");
  const cmd = request([pick]);
  for (const patch of [
    { title: "Rewritten" },
    { project: "Another" },
    { dueDate: null },
    { priority: "normal" },
    { time: "13:00" },
    { minutes: 15 },
    { sourceId: uuid() },
    { configRevision: uuid() },
    { configRevision: undefined },
  ])
    await send("todos", request([{ ...pick, expected: { ...pick.expected, ...patch } }]), 409);
  await send("todos", request([pick, { ...pick, id: uuid() }]), 400);
  await send("todos", request([{ ...pick, follow: true }]), 400);
  await send("todos", { ...cmd, selected: [pick.id] }, 409);
  await send("todos", { ...cmd, selected: [uuid()] }, 409);
  await send(
    "todos",
    {
      ...cmd,
      schedule: schedule([{ id: pick.id, block }]),
      tasks: [{ title: "Same time", planned: true, dueDate: null, block }],
    },
    409,
  );
  const revised = await update({ ...row, title: "Revised work" });
  assert.equal(revised.sources[0].data.items[0].title, "Revised work");
  await send("todos", cmd, 409);
  await update(row);
  await send("connections", { action: "remove", id: reader.id });
  await send("todos", cmd, 409);
  assert.deepEqual(await send("todos"), start);
});

test("a draft accepts a later identical source reading and guards against ambiguous copies, old identities and stale feeds", async (t) => {
  const { send, pick, update, connections } = await setup(t);
  const [s] = connections.sources;
  const [item] = s.data.items;
  const prior = pick.expected.external.key.split(".")[0];
  const duplicate = { ...s, config: { ...s.config, id: uuid() } };
  const choices = (sources, tasks = []) => workChoices({ sources }, tasks);
  assert.equal(choices([s, duplicate]).options.size, 0);
  assert.equal(choices([s], [{ external: { key: prior } }]).options.size, 0);
  assert.equal(choices([s], [{ external: pick.expected.external }]).copied, 1);
  for (const bad of [
    { auth: "needed" },
    { error: "expired" },
    { config: { ...s.config, enabled: false } },
    { updated: Date.now() - 2 * 86400000 },
  ])
    assert.equal(choices([{ ...s, ...bad }]).options.size, 0);
  assert.equal(
    choices([{ ...s, data: { ...s.data, items: [{ ...item, state: "closed" }] } }]).options.size,
    0,
  );
  const changed = await update({ ...row, detail: "unrelated changes" });
  assert(reviewedWork(workChoices(changed, []).options, pick));
  const cmd = request([pick]);
  assert(todoCommand.safeParse(cmd).success);
  const saved = await send("todos", cmd);
  assert.equal(saved.items.length, 1);
  assert.equal(saved.items[0].meta.planned, day);
});

test("owner-picked work and local records share setup review and restart without exposing the source to an assistant", async (t) => {
  const { send, restart, pick, file, reader } = await setup(t);
  const { parseProposal } = await moduleAt("src/shared/setup-plan.ts");
  const original = await readFile(file, "utf8");
  const create = {
    project: { name: "Rollout" },
    tasks: [{ title: "Test cold launch", today: true }],
    goal: { title: "Confirm launch", source: "tasks", target: 1 },
  };
  const proposal = { version: 1, aims: ["build", "plan"], create };
  const fromTools = [pick.expected];
  for (const outside of [
    { ...proposal, fromTools },
    { ...proposal, create: { ...create, fromTools } },
  ])
    assert.throws(
      () => parseProposal(JSON.stringify(outside)),
      (err) => !err.message.includes(row.title),
    );
  const setupBody = {
    requestId: uuid(),
    expectedTasks: 0,
    expectedPlanner: 0,
    today: day,
    create,
    fromTools,
  };
  await send("apply-setup", { ...setupBody, fromTools: [...fromTools, ...fromTools] }, 400);
  await send(
    "apply-setup",
    { ...setupBody, fromTools: [{ ...pick.expected, title: "api_key=TestOnlyLongValueHere" }] },
    400,
  );
  await send("apply-setup", { ...setupBody, fromTools: [{ ...pick.expected, priority: "urgent" }] }, 409);
  assert.equal((await send("todos")).items.length, 0);
  assert.equal((await send("planner")).goals.length, 0);
  await send("apply-setup", setupBody);
  assert.equal(await readFile(file, "utf8"), original);
  const rows = await send("todos");
  const linked = (await send("planner")).goals[0].data.id;
  assert.equal(rows.items.length, 2);
  assert.equal(rows.history[0].calculation.parts[0].total, 2);
  assert(rows.items.every((t) => t.meta.goal === linked && t.project === create.project.name));
  const [copied] = rows.items.filter((t) => t.external);
  assert.equal(copied.title, row.title);
  assert.equal(copied.meta.priority, row.priority);
  assert.equal(copied.meta.planned, day);
  assert.equal(copied.meta.description, "");
  await send("connections", { action: "remove", id: reader.id });
  await restart();
  await send("apply-setup", setupBody);
  assert.deepEqual(await send("todos"), rows);
});

test("setup can bring an open task into an otherwise empty workspace, but never without its current source", async (t) => {
  const { send, pick, reader } = await setup(t);
  const base = { requestId: uuid(), expectedTasks: 0, expectedPlanner: 0, create: {}, today: day };
  await send("apply-setup", base, 400);
  await send("apply-setup", { ...base, fromTools: [] }, 400);
  await send("apply-setup", { ...base, fromTools: [{ ...pick.expected, sourceId: uuid() }] }, 409);
  const cmd = { ...base, fromTools: [pick.expected] };
  await send("apply-setup", cmd);
  const state = await send("todos");
  assert.equal(state.items[0].project, "");
  assert.equal(state.items[0].title, row.title);
  await send("apply-setup", { ...cmd, requestId: uuid(), expectedTasks: 1, expectedPlanner: 1 }, 409);
  assert.deepEqual(await send("todos"), state);
});
