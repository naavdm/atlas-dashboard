import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID as id } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";
const { checkInChanges, previewCheckIn, workReadings, retainedCheckIns } = await moduleAt(
  "src/shared/project-checkin.ts",
);
const { reviewPortfolio } = await moduleAt("src/lib/portfolio-review.ts");
const { portfolio } = await moduleAt("src/shared/portfolio.ts");
const rev = (expectedRevision) => ({ expectedRevision, requestId: id() });
const project = (name = "Orbit", tracking = { method: "manual", manual: 20 }) => ({
  name,
  tracking,
  target: null,
  release: "",
  repository: "",
  links: [],
  milestones: [],
  cover: null,
  color: "mint",
});
const input = { update: "A private note", next: "Confirm installer", createTask: false };
const check = (project, n, expectedProgress, extra = {}) => ({
  ...rev(n),
  action: "checkIn",
  projectName: project.name,
  projectId: project.id,
  entry: { ...input, ...extra },
  expectedProgress,
});
async function create(send, value = project(), n = 0) {
  return (await send("projects", { ...rev(n), action: "saveProject", previous: null, project: value }))
    .projects[0];
}
function propose(name, n, percent = 90, minutes = 1) {
  return {
    ...rev(n),
    action: "propose",
    report: {
      project: name,
      percent,
      agent: "Build assistant",
      summary: "Proposed progress",
      observedAt: new Date(Date.now() - minutes * 60000).toISOString(),
      evidence: ["Build passed"],
    },
  };
}
test("a manual update, blocker and next task are one durable, replay-safe revision", async (t) => {
  const { send, restart } = await isolated(t);
  const p = await create(send);
  const cmd = check(p, 1, 65, { manual: 65, blockers: "Need hardware", createTask: true });
  const saved = await send("projects", cmd);
  assert.equal(saved.revision, 2);
  assert.equal(saved.projects[0].tracking.manual, 65);
  assert.equal(saved.projects[0].tracking.blockers, "Need hardware");
  assert.equal(saved.history[0].percent, 65);
  assert.equal(saved.items[0].title, input.next);
  assert.equal(saved.items[0].dueDate, null);
  assert.equal(saved.checkIns[0].taskId, saved.items[0].id);
  assert.deepEqual(saved.checkIns[0].baseline.open, [saved.items[0].id]);
  await restart();
  assert.deepEqual(await send("projects", cmd), saved);
  await send("projects", { ...cmd, entry: { ...input, manual: 55 } }, 409);
  await send("projects", check(p, 1, 70, { manual: 70 }), 409);
  assert.deepEqual(await send("todos"), saved);
});
test("no write for percent mismatch, foreign identity, invalid text, unsupported override or stale approval", async (t) => {
  const { send } = await isolated(t);
  const p = await create(send, project("Orbit", { method: "tasks" }));
  const other = await create(send, project("Other"), 1);
  const state = await send("projects", propose(other.name, 2));
  for (const [command, status] of [
    [check(p, 3, 100, { createTask: true }), 409],
    [check(p, 3, 55, { manual: 55 }), 400],
    [check(p, 3, null, { createTask: true, next: " " }), 400],
    [check(p, 3, null, { update: "Bearer " + "test".repeat(6) }), 400],
    [check(p, 3, null, { next: "One\nTwo" }), 400],
    [check(p, 3, null, { decision: { reportId: state.reports[0].id, approved: 20 } }), 409],
    [{ ...check(p, 3, null), projectId: other.id }, 409],
    [check(p, 3, null, { manual: 103 }), 400],
    [check(p, 3, null, { projectId: id() }), 400],
  ])
    await send("projects", command, status);
  assert.deepEqual(await send("todos"), state);
});
test("hybrid preview includes both the approved override and the new task, rejection cannot replace it", async (t) => {
  const { send } = await isolated(t);
  const p = await create(send, project("Orbit", { method: "hybrid", hybrid: ["tasks", "agent"] }));
  const r = await send("projects", propose("Orbit", 1));
  assert.equal(previewCheckIn(p, [], r.reports, input, new Date().toISOString()).result.value, null);
  const decision = { reportId: r.reports[0].id, approved: 70 };
  const proposed = { ...input, createTask: true, decision };
  const preview = previewCheckIn(p, [], r.reports, proposed, new Date().toISOString());
  assert.equal(preview.result.value, 35);
  assert.equal(r.reports[0].state, "pending");
  const saved = await send("projects", check(p, 2, 35, proposed));
  assert.equal(saved.checkIns[0].value, 35);
  assert.equal(saved.history[0].percent, 35);
  assert.equal(saved.reports[0].approved, 70);
  await send("projects", check(p, 3, 35, proposed), 409);
  const r2 = await send("projects", propose("Orbit", 3, 45, 2));
  const older = await send(
    "projects",
    check(p, 4, 35, { decision: { reportId: r2.reports[0].id, approved: 45 } }),
  );
  assert.equal(older.checkIns[0].value, 35);
  const r3 = await send("projects", propose("Orbit", 5, 100, 0));
  const closed = await send(
    "projects",
    check(p, 6, 35, { decision: { reportId: r3.reports[0].id, approved: null } }),
  );
  assert.equal(closed.reports[0].state, "rejected");
  assert.equal(closed.items.length, 1);
});
test("report approvals leave non-agent tracking and its evidence intact", async (t) => {
  const { send } = await isolated(t);
  const p = await create(send);
  const r = await send("projects", propose(p.name, 1));
  const cmd = check(p, 2, 20, { decision: { reportId: r.reports[0].id, approved: 100 } });
  const saved = await send("projects", cmd);
  assert.equal(saved.projects[0].tracking.manual, 20);
  assert.equal(saved.checkIns[0].value, 20);
  assert.equal(saved.reports[0].approved, 100);
});
test("net changes distinguish added, moved, reopened and completed work, matching reordered duplicate steps", () => {
  const p = project();
  p.milestones = [
    { title: "Ship", done: true },
    { title: "QA", done: true },
    { title: "Ship", done: false },
  ];
  const base = {
    open: ["one", "gone"],
    done: ["two"],
    steps: [
      { title: "Ship", done: false },
      { title: "Ship", done: true },
      { title: "QA", done: false },
    ],
  };
  const items = [
    { id: "one", completedAt: "today" },
    { id: "two" },
    { id: "three", completedAt: "yesterday" },
  ];
  const changes = checkInChanges({ baseline: base }, items, p);
  assert.deepEqual(changes.completed, [items[0]]);
  assert.deepEqual(changes.added, [items[2]]);
  assert.deepEqual(changes.reopened, [items[1]]);
  assert.equal(changes.removed, 1);
  assert.deepEqual(changes.steps, [{ title: "QA", action: "Met milestone" }]);
  assert.equal(checkInChanges(undefined, items, p), undefined);
});
test("work comparison treats blank counts as absent, separates weights and never rounds an unfinished release to 100%", () => {
  const p = project();
  assert.deepEqual(workReadings(p, []), []);
  p.milestones = [
    { title: "Build", weight: 999, done: true },
    { title: "QA", weight: 1, done: false },
  ];
  assert.deepEqual(
    workReadings(p, [{ completedAt: null }]).map((r) => r.value),
    [0, 50, 99],
  );
});
test("history is scoped to project identity, follows renames, resets on delete and validates portable restores", async (t) => {
  const { send } = await isolated(t);
  const p = await create(send);
  const saved = await send("projects", check(p, 1, 20));
  const renamed = await send("projects", {
    ...rev(2),
    action: "saveProject",
    previous: p.name,
    project: { ...p, name: "Second" },
  });
  assert.equal(renamed.projects[0].id, saved.checkIns[0].projectId);
  const archive = await send("portable");
  const broken = structuredClone(archive);
  broken.todos.checkIns[0].projectId = id();
  await send("recovery", { action: "import", archive: broken }, 400);
  broken.todos.checkIns[0].projectId = p.id;
  broken.todos.checkIns[0].baseline.open.push(id());
  await send("recovery", { action: "import", archive: broken }, 400);
  broken.todos.checkIns[0].baseline.open.pop();
  broken.todos.checkIns[0].at = "2099-01-01T00:00:00Z";
  await send("recovery", { action: "import", archive: broken }, 400);
  const removed = await send("projects", { ...rev(3), action: "removeProject", previous: "Second" });
  assert.deepEqual(removed.checkIns, []);
  const imported = await send("recovery", { action: "import", archive });
  assert.deepEqual((await send("/api/workspace/atlas/owner/todos/" + imported.id)).checkIns, saved.checkIns);
});
test("legacy project gets a stable identity on first check-in, independent from tasks, and archived writes fail", async (t) => {
  const { root, companyId, send, restart } = await isolated(t);
  const p = await create(send);
  const file = join(root, companyId, "todos.json");
  const data = JSON.parse(await readFile(file, "utf8"));
  delete data.projects[0].id;
  await writeFile(file, JSON.stringify(data));
  await restart();
  const saved = await send("projects", check({ ...p, id: undefined }, 1, 20));
  assert(saved.projects[0].id);
  assert.equal(saved.checkIns[0].projectId, saved.projects[0].id);
  await send("projects", {
    ...rev(2),
    action: "saveProject",
    previous: "Orbit",
    project: { ...saved.projects[0], archived: true },
  });
  await send("projects", check(saved.projects[0], 3, 20), 409);
});
test("retention bounds comparisons, clearing leaves decisions, tasks and other projects intact", async (t) => {
  const { send } = await isolated(t);
  const p = await create(send);
  const other = await create(send, project("Relay"), 1);
  await send("projects", check(other, 2, 20));
  let data;
  for (let i = 0; i < retainedCheckIns + 1; i++)
    data = await send("projects", check(p, 3 + i, 20, { update: "Note " + i, createTask: i === 0 }));
  const log = data.checkIns.filter((r) => r.projectId === p.id);
  assert.equal(log.length, retainedCheckIns);
  assert.equal(log.filter((v) => v.baseline).length, 1);
  assert.equal(log[0].update, "Note 12");
  assert.equal(log.at(-1).update, "Note 1");
  const cleared = await send("projects", {
    ...rev(data.revision),
    action: "clearCheckIns",
    projectId: p.id,
    projectName: p.name,
  });
  assert.equal(cleared.checkIns.length, 1);
  assert.equal(cleared.checkIns[0].projectId, other.id);
  assert.deepEqual(cleared.items, data.items);
});
test("a saved check-in counts as recent activity in Review even if percentage stays unchanged", () => {
  const p = { ...project(), id: id() };
  const data = {
    items: [],
    projects: [p],
    history: [{ name: p.name, at: "2026-03-01T12:00:00Z", percent: 20, basis: "Manual estimate" }],
  };
  const quiet = () =>
    reviewPortfolio(portfolio([p], data, "2026-03-15"), data, "2026-03-15", { notes: [], time: [] })
      .get(p.name)
      .reasons.some((r) => r.signal === "quiet");
  assert(quiet());
  data.checkIns = [{ projectId: p.id, at: "2026-03-14T12:00:00Z" }];
  assert(!quiet());
});
