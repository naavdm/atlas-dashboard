import { test } from "node:test";
import { randomUUID as uuid, createHash } from "node:crypto";
import { readFile, writeFile, stat } from "node:fs/promises";
import assert from "node:assert/strict";
import { join } from "node:path";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";

const { attributeReadings, projectReview, projectReviewRows } = await moduleAt("src/shared/attribution.ts");
const { pinnedProject, projectTimeRoute } = await moduleAt("src/shared/projects.ts");
const { progress, blankProject } = await moduleAt("src/shared/tracking.ts");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const at = "2024-01-03T08:30:00Z";
const request = (expectedRevision) => ({ expectedRevision, requestId: uuid() });
const project = (name) => ({ ...blankProject(name, "mint"), tracking: { method: "agent" } });
const report = (name, when = at, percent = 60) => ({
  project: name,
  agent: "Builder",
  observedAt: when,
  percent,
  summary: "Review the build",
  evidence: ["Smoke test"],
});

test("archiving and restoring keep evidence, removal detaches old records and linked recovery survives reuse", async (t) => {
  const { root, companyId, send, restart } = await isolated(t);
  const file = (kind) => join(root, companyId, kind + ".json");
  const read = async (kind) => JSON.parse(await readFile(file(kind), "utf8"));
  const save = (revision, previous, project) =>
    send("projects", { ...request(revision), previous, action: "saveProject", project });
  const first = (await save(0, null, project("Orbit"))).projects[0];
  const submit = await send("projects", { ...request(1), action: "propose", report: report("Orbit") });
  await send("projects", { ...request(2), action: "review", reportId: submit.reports[0].id, approved: 60 });
  const taskId = uuid();
  await send("todos", {
    ...request(3),
    action: "create",
    id: taskId,
    project: "Orbit",
    title: "Keep task",
    dueDate: null,
  });
  const jobId = uuid();
  const values = [
    // Older records have neither exact timing nor stable project IDs.
    ["notes", { title: "Keep note", color: "mint", body: "Original text", pinned: true }],
    ["time", { title: "Planning", at, minutes: 60, kind: "manual" }],
    [
      "usage",
      {
        at,
        provider: "Manual",
        model: "m",
        agent: "A",
        session: "s",
        kind: "billed",
        input: 10,
        output: 5,
        cacheRead: 0,
        cacheWrite: 0,
        reasoning: 0,
        cost: 12,
      },
    ],
    [
      "agents",
      { title: "A", color: "mint", role: "Test", provider: "", model: "", description: "", active: true },
    ],
    [
      "jobs",
      {
        id: jobId,
        title: "Build",
        color: "mint",
        agent: "A",
        schedule: "Daily",
        next: null,
        history: [],
        enabled: false,
        description: "",
      },
    ],
    [
      "events",
      {
        title: "Review",
        color: "mint",
        day: "2025-01-01",
        from: null,
        until: null,
        location: "",
        repeat: null,
        ends: null,
      },
    ],
    ["assignments", { source: "codex", session: "test", jobId }],
    ["assignments", { source: "codex", session: "only-project" }],
    ["rules", { origin: uuid(), label: "Source", field: "agent", match: "A" }],
    ["notes", { title: "Other", color: "mint", body: "Independent", pinned: false, project: "Elsewhere" }],
  ];
  for (const [i, [action, data]] of values.entries()) {
    await send("planner", {
      ...request(i),
      change: { action, data: { id: uuid(), project: "Orbit", ...data } },
    });
  }
  const owner = await save(4, "Orbit", { ...first, name: "Nova" });
  const renamed = owner.projects[0];
  const planner = await send("planner");
  assert.equal(renamed.id, first.id);
  assert.equal(planner.time[0].data.project, "Nova");
  assert(planner.assignments.every((r) => r.data.project === "Nova"));
  assert.equal(planner.rules[0].data.project, "Nova");
  assert.equal(owner.history[0].name, "Nova");
  assert.equal(owner.reports[0].project, "Nova");
  const archived = await save(5, "Nova", { ...renamed, archived: true });
  await restart();
  assert.deepEqual(await send("planner"), planner);
  assert.deepEqual((await send("todos")).history, owner.history);
  assert.deepEqual(archived.reports, owner.reports);
  await save(6, "Nova", renamed);
  const before = await read("planner");
  const removal = { ...request(7), action: "removeProject", previous: "Nova" };
  const removed = await send("projects", removal);
  assert.equal(removed.projects.length, 0);
  assert.equal(removed.history.length, 0);
  assert.equal(removed.reports.length, 0);
  assert.equal(removed.items[0].project, "");
  assert.equal(removed.items[0].id, taskId);

  // Simulate interruption between the two durable writes.
  const next = { todos: await read("todos"), planner: await read("planner") };
  await writeFile(
    file("linked-update"),
    JSON.stringify({ version: 1, next, hash: sha(JSON.stringify(next)) }),
  );
  await writeFile(file("planner"), JSON.stringify(before));
  await restart();
  const after = await send("planner");
  assert.deepEqual(after, next.planner);
  await assert.rejects(stat(file("linked-update")), { code: "ENOENT" });
  assert.equal(after.revision, before.revision + 1);
  for (const kind of ["notes", "time", "usage", "agents", "jobs", "events"]) {
    assert.deepEqual(
      after[kind],
      before[kind].map((row) =>
        row.data.project !== "Nova" ? row : { ...row, data: { ...row.data, project: "" } },
      ),
    );
  }
  assert.equal(after.rules.length, 0);
  assert.deepEqual(
    after.assignments.map((r) => [r.data.project, r.data.session, r.data.jobId]),
    [["", "test", jobId]],
  );
  const second = await save(8, null, project("Nova"));
  assert.notEqual(second.projects[0].id, first.id);
  assert.equal(second.history[0].percent, null);
  assert.equal(second.items[0].project, "");
  await send(
    "planner",
    { ...request(before.revision), change: { action: "time", data: before.time[0].data } },
    409,
  );
  await send("planner", {
    ...request(after.revision),
    change: {
      action: "goals",
      data: {
        id: uuid(),
        title: "Follow new owner",
        color: "mint",
        description: "",
        project: "Nova",
        source: "project",
        target: 100,
        unit: "%",
        archived: false,
        due: null,
        parent: null,
        routine: null,
      },
    },
  });
  // A replay of the original request is harmless even after a new protected
  // project has been created under the old name.
  assert.deepEqual(await send("projects", removal), second);
  await send("projects", { ...removal, ...request(9) }, 409);
  assert.equal((await send("planner")).time[0].data.project, "");
});

test("rename and deletion invalidate stale drafts even without previously linked planner rows", async (t) => {
  const { send } = await isolated(t);
  await send("projects", { ...request(0), action: "saveProject", previous: null, project: project("A") });
  await send("projects", { ...request(1), action: "saveProject", previous: "A", project: project("B") });
  const write = (project, revision) =>
    send(
      "planner",
      {
        ...request(revision),
        change: {
          action: "notes",
          data: { id: uuid(), title: "Later", color: "ocean", pinned: false, body: "", project },
        },
      },
      409,
    );
  await write("A", 0);
  await send("projects", { ...request(2), action: "removeProject", previous: "B" });
  await write("B", 1);
  assert.equal((await send("planner")).notes.length, 0);
});

test("source labels alone require review, a linked directory, repository, ID or manual decision resolves the session", () => {
  const keys = [sha("/personal/project"), sha("/office/project")];
  const p = {
    ...project("Nova"),
    id: uuid(),
    directories: keys.map((key) => ({ key, label: "Laptop" })),
    repository: "sample/app",
    repoKeys: [sha("github.com/sample/app")],
  };
  const row = {
    source: "agentFeed",
    origin: uuid(),
    sourceProject: "Nova",
    project: "Nova",
    session: "case",
    sessionKey: "agentFeed:case",
    total: 9,
    at,
  };
  const check = (patch, projects = [p]) => attributeReadings([{ ...row, ...patch }], projects)[0];
  const ambiguous = check({});
  assert.equal(ambiguous.project, "");
  assert.deepEqual(ambiguous.projectCandidates, ["Nova"]);
  assert.equal(projectReview([ambiguous]).unresolved.length, 1);
  assert.equal(check({ sourceProject: p.id }).project, p.name);
  assert.equal(check({ projectOverride: true }).project, p.name);
  assert.equal(check({ rule: uuid() }).project, p.name);
  const path = check({ pathKeys: keys });
  assert.equal(path.project, p.name);
  const candidateRows = projectReviewRows(
    [
      ambiguous,
      path,
      { ...ambiguous, sessionKey: "unrelated", projectCandidates: ["Other"] },
      { ...ambiguous, sessionKey: "" },
    ],
    "Nova",
  );
  assert.deepEqual(candidateRows, [ambiguous, path]);
  assert.equal(projectReview(candidateRows).unresolved[0].tokens, 18);
  assert.deepEqual(projectReviewRows([ambiguous], "Elsewhere"), []);
  assert(path.attribution.includes(keys[0].slice(0, 8)));
  assert.equal(check({ repoKey: p.repoKeys[0] }).project, p.name);
  const other = { ...p, id: uuid(), name: "Other" };
  assert.equal(check({ repoKey: p.repoKeys[0] }, [p, other]).project, "");
  const prefs = { pinProject: p.name, pinProjectId: p.id };
  assert(pinnedProject(prefs, { ...p, name: "Renamed" }));
  assert(!pinnedProject(prefs, { ...p, id: uuid() }));
  assert(pinnedProject({ pinProject: p.name }, p));
  assert.equal(projectTimeRoute(p), projectTimeRoute({ ...p, name: "Renamed" }));
  assert.notEqual(projectTimeRoute(p), projectTimeRoute({ ...p, id: uuid() }));
});

test("promoted GitHub links cannot survive as hidden aliases when the primary changes", async (t) => {
  const { send, restart } = await isolated(t);
  const save = async (rev, previous, project) =>
    (await send("projects", { ...request(rev), action: "saveProject", previous, project })).projects[0];
  const first = await save(0, null, {
    ...project("A"),
    repository: "sample/main",
    repositories: ["github.com/sample/other", "gitlab.com/group/api"],
  });
  const promoted = await save(1, "A", { ...first, repository: "Sample/Other" });
  assert.deepEqual(promoted.repositories, ["gitlab.com/group/api"]);
  const changed = await save(2, "A", { ...promoted, repository: "sample/replacement" });
  await restart();
  assert.deepEqual((await send("todos")).projects[0].repoKeys, [
    sha("github.com/sample/replacement"),
    sha("gitlab.com/group/api"),
  ]);
  assert.equal(changed.id, first.id);
});

test("approving older evidence later preserves the newest observed progress and exposes missing hybrid inputs", async (t) => {
  const { send, restart } = await isolated(t);
  const p = project("Release");
  await send("projects", { ...request(0), action: "saveProject", previous: null, project: p });
  async function approve(rev, date, approved) {
    const queue = await send("projects", {
      ...request(rev),
      action: "propose",
      report: report(p.name, date, approved),
    });
    return send("projects", {
      ...request(rev + 1),
      action: "review",
      reportId: queue.reports[0].id,
      approved,
    });
  }
  const before = await approve(1, "2025-01-05T00:00:00Z", 78);
  const after = await approve(3, "2025-01-04T00:00:00Z", 34);
  assert.deepEqual(after.history, before.history);
  await restart();
  const state = await send("todos");
  assert.equal(state.reports.length, 2);
  assert.equal(progress(p, [], state.reports).value, 78);
  const mixed = progress(
    { ...p, tracking: { method: "hybrid", hybrid: ["tasks", "agent"] } },
    [],
    state.reports,
  );
  assert.deepEqual(mixed.missing, ["Completed tasks"]);
  assert.equal(mixed.value, 78);
  assert(mixed.usesReport);
});

test("report retention preserves the latest observation when the review inbox reaches its limit", async (t) => {
  const { root, companyId, send, restart } = await isolated(t);
  const p = project("Release");
  await send("projects", { ...request(0), action: "saveProject", previous: null, project: p });
  const file = join(root, companyId, "todos.json");
  const state = JSON.parse(await readFile(file, "utf8"));
  const retained = {
    ...report(p.name, "2024-12-01T10:00:00Z", 85),
    id: uuid(),
    state: "accepted",
    reviewedAt: "2024-12-01T12:00:00Z",
    approved: 85,
  };
  const earlier = {
    ...report(p.name, at, 34),
    id: uuid(),
    state: "accepted",
    reviewedAt: "2024-12-02T12:00:00Z",
    approved: 34,
  };
  state.reports = Array.from({ length: 498 }, (_, i) => ({
    ...report(p.name, new Date(Date.parse(at) + 1000 * (i + 1)).toISOString()),
    id: uuid(),
    state: "pending",
    reviewedAt: null,
    approved: null,
  }));
  state.reports.push(earlier, retained);
  await writeFile(file, JSON.stringify(state));
  await restart();
  const added = await send("projects", {
    ...request(1),
    action: "propose",
    report: report(p.name, "2025-01-03T08:30:00Z", 99),
  });
  assert.equal(added.reports.length, 500);
  assert(added.reports.some((r) => r.id === retained.id));
  assert(!added.reports.some((r) => r.id === earlier.id));
  assert.equal(added.history[0].percent, 85);
  await send(
    "projects",
    { ...request(2), action: "propose", report: report(p.name, "2025-01-04T08:30:00Z", 99) },
    409,
  );
  assert.equal((await send("todos")).history[0].percent, 85);
});

test("older, mismatched and unavailable connectors cannot overwrite a newer GitHub milestone", async (t) => {
  const { root } = await isolated(t);
  const { HomeTodos } = await moduleAt("src/todos.ts");
  const repo = "test/orbit";
  const evidence = (closed, month) => ({
    number: 3,
    identity: "b".repeat(24),
    title: "Ship",
    repository: repo,
    closed,
    open: 10 - closed,
    recorded: "2025-0" + month + "-01T10:00:00Z",
  });
  const source = (proof) => ({
    config: { id: uuid(), source: "github", target: "Test/Orbit", enabled: true },
    data: { items: [], milestones: [proof] },
  });
  const stale = source(evidence(2, 1));
  const latest = source(evidence(8, 3));
  const invalid = source(evidence(10, 4));
  invalid.config.target = "test/different";
  const expired = source(evidence(10, 5));
  expired.auth = "needed";
  const sources = [stale, expired, invalid, latest];
  const store = new HomeTodos(join(root, "milestone-lab.json"), async () => ({ sources }));
  const save = (revision, previous, project) =>
    store.command({ ...request(revision), action: "saveProject", previous, project });
  const seed = {
    ...project("Orbit"),
    repository: repo,
    tracking: { method: "github", github: evidence(10, 9) },
  };
  const first = await save(0, null, seed);
  assert.equal(first.history[0].percent, 80);
  latest.config.enabled = false;
  assert.equal(await store.refreshSource(stale.config.id), false);
  assert.equal(await store.refreshSource(expired.config.id), false);
  const changed = await save(1, "Orbit", { ...first.projects[0], release: "Next" });
  assert.equal(changed.history.length, 1);
  assert.equal(changed.projects[0].tracking.github.closed, 8);
  stale.data.milestones = [evidence(6, 6)];
  assert.equal(await store.refreshSource(stale.config.id), true);
  const updated = await store.get();
  assert.equal(updated.history[0].percent, 60);
  assert.equal(updated.projects[0].tracking.github.recorded, evidence(6, 6).recorded);
});
