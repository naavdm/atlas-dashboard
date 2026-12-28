import { test } from "node:test";
import { randomUUID as uuid } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";

const { addHistory, captureProgressBefore } = await moduleAt("src/project-history.ts");
const { progress, blankProject } = await moduleAt("src/shared/tracking.ts");
const { comparableProgress, historyItem, historyLimit, matchesReading } = await moduleAt(
  "src/shared/progress-history.ts",
);
const { goalMetrics } = await moduleAt("src/studio/metrics.ts");
const { projectFacts } = await moduleAt("src/studio/insight-progress.ts");
const at = (day) => "2026-03-" + String(day).padStart(2, "0") + "T12:00:00.000Z";
const target = { source: "project", project: "Orbit", target: 100 };
const period = { first: "2026-03-05", last: "2026-03-11", days: 7 };
const project = (tracking = { method: "auto" }) => ({ ...blankProject("Orbit", "mint"), tracking });
const item = (day) => ({
  project: "Orbit",
  title: "Sensitive test title",
  id: uuid(),
  completedAt: day ? at(day) : null,
});
function fixture(p) {
  const state = { projects: [p], items: [], reports: [], history: [] };
  const update = (day, mutate) => {
    const previous = captureProgressBefore(state);
    mutate(p, state);
    addHistory(state, at(day), previous);
    for (const row of state.history) historyItem.parse(row);
    return state.history[0];
  };
  addHistory(state, at(1), new Map());
  return { state, update };
}

test("same score can represent a new method, task replacement, or a different approved observation", () => {
  const { state, update } = fixture(project());
  const active = update(2, (_, s) => s.items.push(item(2)));
  const direct = update(3, (p) => (p.tracking.method = "tasks"));
  const hybrid = update(4, (p) => (p.tracking = { method: "hybrid", hybrid: ["tasks", "agent"] }));
  assert.equal(active.percent, 100);
  assert.equal(hybrid.percent, 100);
  assert(!comparableProgress(active, direct));
  assert(!comparableProgress(hybrid, direct));
  const replaced = update(5, (_, s) => (s.items = [item(5)]));
  assert(!comparableProgress(hybrid, replaced));
  assert.equal(replaced.percent, 100);
  const report = (day) => ({
    id: uuid(),
    agent: "Agent",
    project: "Orbit",
    state: "accepted",
    percent: 80,
    approved: 60,
    observedAt: at(day),
    reviewedAt: at(day),
  });
  const first = update(6, (_, s) => s.reports.push(report(6)));
  const fresh = update(7, (_, s) => s.reports.push(report(7)));
  assert.equal(first.percent, 80);
  assert.equal(fresh.percent, 80);
  assert.notEqual(fresh, first);
  assert.equal(fresh.calculation.parts[1].report.proposed, 80);
  assert.equal(fresh.calculation.parts[1].report.approved, 60);
  assert(!comparableProgress(replaced, first));
  assert(comparableProgress(first, fresh));
  assert.equal(
    update(8, (_, s) => s.reports.push(report(4))),
    fresh,
  );
  assert.equal(
    update(9, (p) => p.tracking.hybrid.reverse()),
    fresh,
  );
  const live = progress(state.projects[0], state.items, state.reports);
  assert(matchesReading(historyItem.parse(fresh), live));
  assert(!matchesReading(historyItem.parse(first), live));
  assert(!JSON.stringify(state.history).includes("Sensitive test title"));
});

test("weighted scope and hybrid input precision stay aligned with the final percentage", () => {
  const p = {
    ...project({ method: "hybrid", hybrid: ["weighted", "manual"], manual: 2 }),
    milestones: [
      { title: "Build", weight: 2, done: true },
      { title: "Deliver", done: false },
    ],
  };
  const { state, update } = fixture(p);
  const original = state.history[0];
  assert.equal(original.percent, 34); // (66.666... + 2) / 2, not (67 + 2) / 2
  assert.equal(progress(p, []).value, 34);
  assert(!historyItem.safeParse({ ...original, percent: 35 }).success);
  const invalid = structuredClone(original);
  invalid.calculation.parts[0].done = 8;
  assert(!historyItem.safeParse(invalid).success);
  assert.equal(
    update(2, (p) => p.milestones.reverse()),
    original,
  );
  const changed = update(3, (p) => {
    p.milestones[0].weight = 2;
    p.milestones[1].weight = 1;
  });
  assert(!comparableProgress(original, changed));
  const more = update(4, (p) => (p.milestones[0].done = true));
  assert(comparableProgress(more, changed));
  assert.equal(more.percent, 51);
  const weighted = update(5, (p) => {
    p.tracking = { method: "weighted" };
    p.milestones[0].weight = 1000;
    p.milestones[1].done = false;
  });
  assert.equal(weighted.percent, 99);
  assert(!JSON.stringify(state.history).includes("Deliver"));
});

test("a repository denominator, identity change or pause breaks continuity without disclosing paths", () => {
  const proof = {
    repository: "team/hidden",
    identity: "a".repeat(24),
    number: 1,
    title: "Delivery",
    closed: 1,
    open: 2,
    recorded: at(1),
  };
  const p = { ...project({ method: "github", github: proof }), repository: proof.repository };
  const { state, update } = fixture(p);
  const first = state.history[0];
  const next = update(2, () => {
    proof.open = 1;
    proof.closed = 2;
  });
  assert(comparableProgress(next, first));
  const extra = update(3, () => (proof.open = 2));
  assert(!comparableProgress(extra, next));
  const alias = update(4, () => (proof.identity = "b".repeat(24)));
  assert(!comparableProgress(alias, extra));
  const paused = update(5, () => {
    proof.gitlab = { reader: uuid(), project: "c".repeat(24), group: false, paused: true };
  });
  assert.equal(paused.percent, null);
  assert(!comparableProgress(paused, alias));
  assert(!JSON.stringify(state.history).includes(proof.repository));
});

test("only comparable daily readings inform pace and insights, missing history never gets a fabricated date", () => {
  const { state, update } = fixture(project({ method: "tasks" }));
  update(2, (_, s) => (s.items = [item(), item(), item()]));
  update(7, (_, s) => (s.items[0].completedAt = at(7)));
  assert(!goalMetrics(target, {}, state, "2026-03-07").separateReadings);
  assert.equal(projectFacts(period, state).length, 1);
  update(8, (_, s) => (s.items = [item(8), item(8), item()]));
  assert.deepEqual(projectFacts(period, state), []);
  const data = goalMetrics(target, {}, state, "2026-03-11");
  assert.equal(data.value, 67);
  assert(data.separateReadings);
  assert.equal(data.forecast, null);
  assert.equal(data.weekly, null);
  assert.equal(data.series.at(-1).day, "2026-03-08");
  const live = goalMetrics(target, {}, { ...state, history: [] }, "2026-03-11");
  assert(live.available);
  assert.equal(live.value, 67);
  assert.deepEqual(live.series, []);
  assert.equal(goalMetrics(target, {}, state, "2026-03-06", true).value, 0);
  const gap = update(9, (_, s) => (s.items = []));
  assert.equal(gap.percent, null);
  assert(!goalMetrics(target, {}, state, "2026-03-09", true).available);
  update(10, (_, s) => (s.items = [item(10), item()]));
  assert.equal(goalMetrics(target, {}, state, "2026-03-11").forecast, null);
  const hybrid = fixture(project({ method: "hybrid", hybrid: ["tasks", "agent"] }));
  hybrid.update(2, (_, s) => (s.items = [item(), item()]));
  hybrid.update(7, (_, s) => (s.items[0].completedAt = at(7)));
  assert.deepEqual(projectFacts(period, hybrid.state), []);
});

test("a busy project cannot evict an archived project's latest evidence or renew its date", () => {
  const busy = project({ method: "manual", manual: 90 });
  const quiet = { ...project({ method: "manual", manual: 27 }), name: "Archive", archived: true };
  const retained = [
    { name: quiet.name, at: at(2), percent: 27, basis: "Manual estimate" },
    { name: quiet.name, at: at(1), percent: 24, basis: "Manual estimate" },
  ];
  const state = {
    items: [],
    projects: [busy, quiet],
    history: Array.from({ length: historyLimit - 2 }, () => ({
      name: busy.name,
      at: at(4),
      percent: 90,
      basis: "Manual estimate",
    })).concat(retained),
  };
  for (let day = 5; day < 10; day++) {
    const before = captureProgressBefore(state);
    busy.tracking.manual = day + 50;
    addHistory(state, at(day), before);
  }
  assert.equal(state.history.length, historyLimit);
  assert.deepEqual(
    state.history.filter((h) => h.name === quiet.name),
    retained,
  );
  const before = captureProgressBefore(state);
  quiet.archived = false;
  addHistory(state, at(10), before);
  assert.equal(state.history[0].at, at(9));
});

test("an older store with unlinked rows still respects the shared history cap", () => {
  const saved = project({ method: "manual", manual: 24 });
  const state = {
    items: [],
    projects: [saved],
    history: Array.from({ length: historyLimit }, (_, n) => ({
      name: "Original " + n, at: at(1), percent: 5, basis: "Manual estimate",
    })),
  };
  const before = captureProgressBefore(state);
  saved.tracking.manual = 42;
  addHistory(state, at(2), before);
  assert.equal(state.history[0].name, saved.name);
  assert.equal(state.history[0].percent, 42);
  assert.equal(state.history.length, historyLimit);
});

test("rechecking a restore separates changes in evidence from known work dates", () => {
  const { state, update } = fixture(project({ method: "hybrid", hybrid: ["manual", "tasks"], manual: 100 }));
  update(2, (_, s) => s.items.push(item(2)));
  state.items = []; // Imported evidence is missing, but the percentage is still 100.
  const check = update(7, () => {});
  assert(check.reconciled);
  assert.equal(check.percent, 100);
  assert.equal(
    update(8, () => {}),
    check,
  );
  const current = goalMetrics(target, {}, state, "2026-03-10");
  assert(current.available);
  assert.equal(current.value, 100);
  assert.equal(current.series.at(-1).day, "2026-03-02");
  assert.equal(current.weekly, null);
});

test("legacy dates survive edits, rename, recovery and portable import with the new breakdowns", async (t) => {
  const { send, restart, root, companyId } = await isolated(t);
  const save = (expectedRevision, previous, p) =>
    send("projects", { requestId: uuid(), expectedRevision, action: "saveProject", previous, project: p });
  const first = (await save(0, null, project({ method: "manual", manual: 45 }))).projects[0];
  const path = join(root, companyId, "todos.json");
  const data = JSON.parse(await readFile(path, "utf8"));
  const legacy = { name: "Orbit", at: at(2), percent: 45, basis: "Manual estimate" };
  data.history = [legacy];
  await writeFile(path, JSON.stringify(data));
  await restart();
  const renamed = await save(1, "Orbit", { ...first, name: "Portal" });
  assert.deepEqual(renamed.history, [{ ...legacy, name: "Portal" }]);
  const changed = await save(2, "Portal", {
    ...renamed.projects[0],
    tracking: { method: "manual", manual: 70 },
  });
  assert.equal(changed.history.length, 2);
  assert.equal(changed.history[0].calculation.parts[0].value, 70);
  const snapshot = await send("recovery", { action: "snapshot", label: "History" });
  const old = changed.history;
  const route = (id) => "/api/workspace/atlas/owner/todos/" + id;
  const archive = await send("portable");
  assert.deepEqual(archive.todos.history, old);
  const forged = structuredClone(archive);
  forged.todos.history[0].percent = 40;
  await send("recovery", { action: "import", archive: forged }, 400);
  const restored = await send("recovery", { action: "restore", id: snapshot.id });
  await restart();
  assert.deepEqual((await send(route(restored.id))).history, old);
  const portable = await send("/api/workspace/atlas/owner/recovery/" + restored.id, {
    action: "import",
    archive,
  });
  await restart();
  assert.deepEqual((await send(route(portable.id))).history, old);
});
