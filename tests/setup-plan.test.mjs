import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";

const { setupPlan, parseProposal, setupPrompt, proposalText, planBytes } =
  await moduleAt("src/shared/setup-plan.ts");
const { isSharedHome } = await moduleAt("src/shared/atlas-home-preferences.ts");
const { starterHome } = await moduleAt("src/shared/atlas-setup.ts");
const good = {
  version: 1,
  aims: ["build", "plan"],
  screen: "desk",
  tools: ["codex", "hermes", "github"],
  create: {
    project: { name: "Test garden" },
    tasks: [
      { title: "Confirm review", today: true, priority: "high" },
      {
        title: "Check changes",
        planned: "2027-01-09",
        due: "2027-01-11",
        minutes: 45,
        checklist: ["Run the tests", "Inspect the logs"],
      },
    ],
    goal: { title: "Two actions", source: "tasks", target: 2 },
    routine: { title: "Prepare agenda", days: "weekdays", time: "09:10" },
    automation: { title: "Nightly reports", schedule: "Fridays" },
  },
};
const command = () => ({
  requestId: randomUUID(),
  today: "2026-12-17",
  expectedTasks: 0,
  expectedPlanner: 0,
  create: good.create,
});
test("setup proposals are declarative, bounded, strict and free from workspace exports", () => {
  assert.ok(isSharedHome(starterHome("overview", true)));
  assert.deepEqual(parseProposal(JSON.stringify(good)), good);
  for (const bad of [
    { version: 2 },
    { aims: [] },
    { tools: ["codex", "codex"] },
    { workspace: "test" },
    { theme: "dark" },
    { tools: ["custom_shell"] },
    { widgets: [{ id: "clock", lane: "center", size: "huge" }] },
    { create: { goal: good.create.goal } },
    { create: { goal: { title: "Linked", source: "project", target: 5 } } },
    { create: { automation: { ...good.create.automation, enabled: true } } },
    { create: { project: { name: "<script>" } } },
    { create: { tasks: [{ title: "Bearer random" }] } },
    { create: { routine: { ...good.create.routine, time: "24:00" } } },
    { create: { tasks: [{ title: "Open https://example.org" }] } },
    { create: { tasks: [{ title: "Example", due: "2026-02-29" }] } },
    { create: { project: { name: "test", path: "/tmp" } } },
    { create: { project: { name: "C:\\test" } } },
  ]) {
    assert.equal(setupPlan.safeParse({ ...good, ...bad }).success, false, JSON.stringify(bad));
  }
  assert.doesNotMatch(setupPrompt(good), /Test garden|Two actions/);
  assert.throws(() => parseProposal(" ".repeat(25000)));
  assert.throws(() => parseProposal("{"), /JSON/);
});
test("setup reads plans, estimates and subtasks as data with bounded text and no external instructions", () => {
  const plan = (extra) => ({ version: 1, aims: ["plan"], create: { tasks: [{ title: "Build", ...extra }] } });
  for (const invalid of [
    { today: true, planned: "2027-01-01" },
    { planned: "2027-02-29" },
    { minutes: 0 },
    { minutes: 1.2 },
    { minutes: -5 },
    { minutes: 10081 },
    { minutes: "90" },
    { checklist: [] },
    { checklist: ["Task", "task "] },
    { checklist: ["https://example.test/"] },
    { checklist: ["token=do-not-log"] },
    { checklist: ["/private/test"] },
    { checklist: [{ title: "Run", done: true }] },
    { checklist: ["x".repeat(161)] },
    { checklist: Array.from({ length: 65 }, (_, i) => "Item " + i) },
    { depends: ["secret-id"] },
    { enabled: true },
  ])
    assert.throws(() => parseProposal(JSON.stringify(plan(invalid))));
  assert.throws(
    () => parseProposal(JSON.stringify(plan({ checklist: ["token=do-not-log"] }))),
    (error) => /subtask/.test(error.message) && !error.message.includes("do-not-log"),
  );
  assert.deepEqual(parseProposal(proposalText(plan({}))), plan({}));
  assert.match(setupPrompt(), /Subtasks are new and unchecked/);
});
test("added whitespace never makes a stored setup draft too large to reopen", () => {
  const plan = {
    version: 1,
    aims: ["plan"],
    create: {
      tasks: Array.from({ length: 25 }, (_, i) => ({
        title: "Job " + i,
        checklist: Array.from({ length: 30 }, (_, j) => "Action " + j + " " + "z".repeat(16)),
      })),
    },
  };
  assert(Buffer.byteLength(JSON.stringify(plan)) <= planBytes);
  assert(Buffer.byteLength(JSON.stringify(plan, null, 2)) > planBytes);
  assert.deepEqual(parseProposal(proposalText(plan)), plan);
});
test("stateless MCP can describe and check setup without project or mutation access", () => {
  const rpc = (method, params = {}, id) => ({ jsonrpc: "2.0", method, params, id });
  const messages = [
    rpc(
      "initialize",
      { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } },
      1,
    ),
    rpc("notifications/initialized"),
    rpc("tools/list", {}, 2),
    rpc("tools/call", { name: "atlas_setup_guide" }, 3),
    rpc("tools/call", { name: "atlas_validate_setup", arguments: good }, 4),
    rpc("tools/call", { name: "atlas_validate_setup", arguments: { ...good, command: "run" } }, 5),
    rpc("tools/call", { name: "atlas_project" }, 6),
    rpc("tools/call", { name: "atlas_validate_setup", arguments: { ...good, tracking: "manual" } }, 7),
    rpc(
      "tools/call",
      {
        name: "atlas_validate_setup",
        arguments: { ...good, widgets: [{ id: "customA", lane: "left", size: "small" }] },
      },
      8,
    ),
    rpc(
      "tools/call",
      {
        name: "atlas_validate_setup",
        arguments: { ...good, tools: ["PrivateRejectedValue"] },
      },
      9,
    ),
  ];
  const result = spawnSync(process.execPath, ["dist/web/atlas-mcp.mjs", "--setup"], {
    timeout: 5000,
    encoding: "utf8",
    input: messages.map((x) => JSON.stringify(x)).join("\n") + "\n",
  });
  assert.equal(result.status, 0, result.stderr);
  const rows = result.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    rows[1].result.tools.map((t) => t.name),
    ["atlas_setup_guide", "atlas_validate_setup"],
  );
  assert.match(rows[2].result.structuredContent.instructions, /Claude Code/);
  assert.deepEqual(rows[3].result.structuredContent, good);
  assert.ok(rows[4].result.isError);
  assert.ok(rows[5].error);
  const ids = rows[1].result.tools[1].inputSchema.properties.widgets.items.properties.id.enum;
  assert(ids.includes("budget"));
  assert(!ids.some((id) => /^custom[A-D]$/.test(id)));
  assert.match(rows[6].result.structuredContent.error, /Omit tools for manual/);
  assert.match(rows[7].result.structuredContent.error, /widget IDs/);
  assert.match(rows[8].result.structuredContent.error, /integration IDs/);
  assert(!result.stdout.includes("PrivateRejectedValue"));
});
test("setup commits one recoverable pair, survives restart, rejects replay changes and stale tabs", async (t) => {
  const { send, restart } = await isolated(t);
  const c = command();
  await send("apply-setup", { ...c, tools: ["codex"] }, 400);
  await send(
    "apply-setup",
    { ...c, create: { ...c.create, goal: { ...c.create.goal, due: "2026-12-01" } } },
    400,
  );
  assert.equal((await send("todos")).items.length, 0);
  await send("apply-setup", c);
  await restart();
  await send("apply-setup", c);
  await send("apply-setup", command(), 409);
  await send("apply-setup", { ...c, create: { project: { name: "Other" } } }, 409);
  await send("apply-setup", { ...command(), expectedTasks: 1, expectedPlanner: 1 }, 409);
  const a = await send("todos"),
    b = await send("planner");
  assert.equal(a.items.length, 2);
  assert.equal(a.revision, 1);
  assert.equal(b.revision, 1);
  assert.equal(a.items[0].meta.planned, c.today);
  assert.equal(a.items[0].dueDate, null);
  assert.equal(a.items[1].dueDate, "2027-01-11");
  assert.equal(a.items[1].meta.planned, "2027-01-09");
  assert.equal(a.items[1].meta.minutes, 45);
  assert.deepEqual(a.items[1].meta.checklist, [
    { title: "Run the tests", done: false },
    { title: "Inspect the logs", done: false },
  ]);
  assert.equal(a.items[0].meta.minutes, 0);
  assert.deepEqual(a.items[0].meta.checklist, []);
  assert.equal(a.items[0].meta.goal, b.goals[0].data.id);
  assert.equal(b.goals[0].data.source, "linked");
  assert.equal(b.routines.length, 1);
  assert.deepEqual(b.routines[0].data.schedule.weekdays, [0, 1, 2, 3, 4]);
  assert.equal(b.jobs[0].data.enabled, false);
  assert.equal((await send("connections")).sources.length, 0);
});
test("alternate sources resolve against new local records and concurrent confirmations cannot duplicate", async (t) => {
  const { send } = await isolated(t);
  for (const [i, source] of ["routine", "manual", "focus", "project"].entries()) {
    const create = {
      goal: { title: "Test", source, target: 90 },
      routine: good.create.routine,
      project: { name: "Test " + i },
    };
    const c = { ...command(), expectedTasks: i, expectedPlanner: i, create };
    await Promise.all([send("apply-setup", c), send("apply-setup", c)]);
    const b = await send("planner");
    assert.equal(b.goals.length, i + 1);
    if (!i) assert.equal(b.goals[0].data.routine, b.routines[0].data.id);
    if (source === "focus") assert.equal(b.goals[0].data.target, 1.5);
  }
});

test("only local review can bind a proposal to an active saved project", async (t) => {
  const { send, restart } = await isolated(t);
  await send("apply-setup", command());
  const project = (await send("todos")).projects[0];
  const create = {
    tasks: [{ title: "Check the labels", today: true }],
    goal: { title: "Schedule a review", source: "focus", target: 60 },
  };
  const next = { ...command(), expectedTasks: 1, expectedPlanner: 1, create, projectId: project.id };
  assert(!setupPlan.safeParse({ ...good, projectId: project.id }).success);
  assert(!setupPlan.safeParse({ ...good, create: { ...create, projectId: project.id } }).success);
  await send("apply-setup", { ...next, projectId: randomUUID() }, 409);
  await send("apply-setup", { ...next, create: good.create }, 400);
  await send("apply-setup", next);
  await restart();
  await send("apply-setup", next);
  const a = await send("todos"),
    b = await send("planner");
  assert.deepEqual(a.projects, [project]);
  assert.equal(a.items.length, 3);
  assert.equal(a.items[0].project, project.name);
  assert.equal(b.goals[0].data.project, project.name);
  assert.equal(b.goals[0].data.target, 1);
});

test("owner-picked code links are excluded from AI proposals and applied atomically with the new project", async (t) => {
  const { send, restart } = await isolated(t);
  const repo = { kind: "repository", remote: "github.com/studio/desktop" };
  const folder = { kind: "directory", label: "Laptop", key: "b".repeat(64) };
  const c = { ...command(), projectLink: repo };
  for (const link of [repo, folder]) {
    assert.throws(() => parseProposal(JSON.stringify({ ...good, projectLink: link })));
    assert.throws(() =>
      parseProposal(JSON.stringify({ ...good, create: { ...good.create, project: { name: "Demo", link } } })),
    );
  }
  for (const invalid of [
    { ...repo, remote: "https://github.com/x/y" },
    { ...repo, remote: "github.com/team/sk-test-abcdefghijk" },
    { ...repo, identity: "a".repeat(24) },
    { ...folder, key: "/tmp/dir" },
    { ...folder, label: "C:\\work\\app" },
    { ...folder, path: "folder" },
  ]) {
    await send("apply-setup", { ...c, projectLink: invalid }, 400);
  }
  await send("apply-setup", { ...c, create: { tasks: [{ title: "No project" }] } }, 400);
  await send(
    "apply-setup",
    { ...c, projectLink: { kind: "repository", remote: "gitlab.com/group/name", identity: "a".repeat(24) } },
    409,
  );
  assert.equal((await send("todos")).items.length, 0);
  await send("apply-setup", c);
  await restart();
  await send("apply-setup", c);
  await send("apply-setup", { ...c, projectLink: folder }, 409);
  const a = await send("todos");
  assert.equal(a.projects.length, 1);
  assert.equal(a.projects[0].repository, "studio/desktop");
  assert.equal(a.projects[0].repoKeys.length, 1);
  const next = {
    ...command(),
    expectedTasks: 1,
    expectedPlanner: 1,
    create: { project: { name: "Browser" } },
  };
  await send("apply-setup", { ...next, projectLink: repo }, 409);
  assert.deepEqual(await send("todos"), a);
  await send("apply-setup", { ...next, projectLink: folder });
  const b = await send("todos");
  assert.deepEqual(b.projects[0].directories, [{ key: folder.key, label: folder.label }]);
  assert.equal((await send("connections")).sources.length, 0);
  await send(
    "apply-setup",
    {
      ...command(),
      expectedTasks: 2,
      expectedPlanner: 2,
      create: { project: { name: "Extra" } },
      projectLink: folder,
    },
    409,
  );
  assert.deepEqual(await send("todos"), b);
});
