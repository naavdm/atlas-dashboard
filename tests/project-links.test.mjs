import { test } from "node:test";
import { createHash, randomUUID as uuid } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";
const { projectAncestors, canonicalRepository } = await moduleAt("src/shared/project-path.ts");
const { attributeReadings, projectReview } = await moduleAt("src/shared/attribution.ts");
const { readings } = await moduleAt("src/shared/analytics.ts");
const hash = (s) => createHash("sha256").update(s).digest("hex");
const orbit = {
  name: "Orbit",
  repository: "Acme/Orbit",
  color: "mint",
  cover: null,
  target: null,
  release: "",
  links: [],
  milestones: [],
  repositories: ["gitlab.com/group/api"],
  directories: [{ key: hash("/Dev/Orbit"), label: "Desktop" }],
  priority: "high",
  hourlyRate: 65.75,
  category: "Design",
};
const project = {
  ...orbit,
  id: uuid(),
  repoKeys: [hash("github.com/acme/orbit"), hash("gitlab.com/group/api")],
};
const nested = {
  ...orbit,
  name: "SDK",
  repository: "",
  repositories: [],
  directories: [{ key: hash("/Dev/Orbit/sdk"), label: "Submodule" }],
};
const row = {
  id: uuid(),
  source: "codex",
  origin: uuid(),
  label: "CLI",
  sessionKey: "codex:thread",
  session: "thread",
  project: "Orbit",
  sourceProject: "Orbit",
  agent: "Agent",
  total: 222,
  at: "2026-03-01T04:30:00Z",
};

test("directory matching is canonical on Windows and case-sensitive on Unix, and excludes broad roots", () => {
  assert.deepEqual(projectAncestors("/Dev/Orbit/./src//"), ["/Dev/Orbit/src", "/Dev/Orbit", "/Dev"]);
  assert.deepEqual(projectAncestors("D:\\Dev\\Orbit\\SRC"), ["d:/dev/orbit/src", "d:/dev/orbit", "d:/dev"]);
  assert.deepEqual(projectAncestors("\\\\?\\D:\\Dev\\Orbit"), ["d:/dev/orbit", "d:/dev"]);
  assert.deepEqual(projectAncestors("\\\\Host\\Share\\Dev\\Orbit"), [
    "//host/share/dev/orbit",
    "//host/share/dev",
  ]);
  assert.deepEqual(projectAncestors("\\\\?\\UNC\\Host\\Share\\Dev"), ["//host/share/dev"]);
  for (const raw of ["", "/", "~", "src", "/test/../other", "D:\\", "\\\\host\\share", "D:/a:*", null])
    assert.deepEqual(projectAncestors(raw), []);
  assert.equal(projectAncestors("/x".repeat(120)).length, 24);
});
test("canonical remotes strip transport only, rejecting secret-bearing and unrelated inputs", () => {
  assert.equal(canonicalRepository("git@GitHub.com:Acme/Repo.git"), "github.com/acme/repo");
  assert.equal(canonicalRepository("https://gitlab.com/Team/A/One/"), "gitlab.com/team/a/one");
  assert.equal(canonicalRepository("ssh://git@bitbucket.org/team/repo.git"), "bitbucket.org/team/repo");
  for (const raw of [
    "",
    "http://github.com/acme/repo",
    "https://a@github.com/org/repo",
    "https://github.com/org/repo?token=redacted",
    "https://github.com/org/..",
    "github.com.evil/org/project",
    "https://gitlab.com/org/repo/-/issues",
    "github.com/org/repo/extra",
    "github.com/a/%2e%2e",
  ])
    assert.equal(canonicalRepository(raw), "");
});

test("closest directory wins, disagreements stay unassigned and basename alone is not proof", () => {
  const keys = projectAncestors("/Dev/Orbit/sdk/core").map(hash);
  const mark = (extra, projects = [project, nested]) =>
    attributeReadings([{ ...row, ...extra }], projects)[0];
  const sub = mark({ pathKeys: keys });
  assert.equal(sub.project, "SDK");
  assert.equal(sub.attribution, "Directory · Submodule");
  const conflict = mark({ pathKeys: keys, repoKey: project.repoKeys[0] });
  assert.equal(conflict.project, "");
  assert.deepEqual(conflict.projectCandidates, ["SDK", "Orbit"]);
  assert.equal(mark({ repoKey: project.repoKeys[1] }).project, "Orbit");
  assert.equal(mark({ source: "agentFeed", sourceProject: project.id }).project, "Orbit");
  assert.equal(mark({}).project, "");
  assert.deepEqual(mark({}).projectCandidates, ["Orbit"]);
  assert.equal(mark({ origin: undefined, source: "local" }).project, "Orbit");
  assert.equal(mark({ pathKeys: keys, rule: uuid(), project: "Manual" }).project, "Manual");
  assert.equal(mark({ pathKeys: keys, projectOverride: true, project: "Override" }).project, "Override");
  assert.equal(mark({ pathKeys: keys }, [nested, { ...nested, name: "Other" }]).project, "");
  const mixed = projectReview([sub, conflict, mark({ sessionKey: "", session: "" })]);
  assert.equal(mixed.withoutSession, 1);
  assert.equal(mixed.unresolved.length, 1);
  assert.equal(mixed.unresolved[0].tokens, row.total * 2);
  assert.deepEqual(projectReview([sub, sub]).unresolved, []);
});

test("repository digests, durable ids, archive and local decisions survive rename and restart", async (t) => {
  const { send, restart } = await isolated(t);
  let revision = 0;
  async function save(p, previous = null, status = 200) {
    const value = await send(
      "projects",
      { requestId: uuid(), expectedRevision: revision, action: "saveProject", previous, project: p },
      status,
    );
    if (status === 200) revision++;
    return value.projects?.[0];
  }
  await save({ ...orbit, repositories: ["https://github.com/acme/repo?invalid"] }, null, 400);
  await save({ ...orbit, directories: [orbit.directories[0], orbit.directories[0]] }, null, 400);
  const saved = await save({ ...orbit, repoKeys: [hash("fake")] });
  assert.ok(saved.id);
  assert.deepEqual(saved.repoKeys, project.repoKeys);
  await save({ ...saved, id: uuid() }, saved.name, 409);
  const assignment = {
    id: uuid(),
    source: "codex",
    origin: row.origin,
    session: row.session,
    project: saved.name,
  };
  await send("planner", {
    requestId: uuid(),
    expectedRevision: 0,
    change: { action: "assignments", data: assignment },
  });
  const changed = await save({ ...saved, name: "Renamed", archived: true }, saved.name);
  assert.equal(changed.id, saved.id);
  await restart();
  const projects = (await send("todos")).projects;
  assert.deepEqual(projects[0], changed);
  const source = {
    config: { id: row.origin, source: "codex", label: "Test", enabled: true },
    data: { usage: [row] },
  };
  const merged = attributeReadings(
    readings(await send("planner"), { sources: [source, source] }, "UTC"),
    projects,
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].project, "Renamed");
  assert.equal(merged[0].attribution, "Session assignment");
  const restored = await save({ ...changed, archived: false }, changed.name);
  assert.equal(restored.id, saved.id);
});

test("project work queue prioritizes unblocked overdue tasks and explains project dependencies", async () => {
  const { workQueue, projectAction, projectTaskGroups } = await moduleAt("src/shared/project-work.ts");
  const task = (name, meta = {}, dueDate = null) => ({
    id: uuid(),
    title: name,
    dueDate,
    completedAt: null,
    meta: { depends: [], stage: "queue", priority: "normal", ...meta },
  });
  const a = task("Build"),
    b = task("Review", { depends: [a.id], priority: "urgent" }, "2026-01-01"),
    c = task("Fix release", { priority: "high" }, "2026-03-01"),
    delayed = task("Check report", { stage: "waiting" }, "2026-02-01");
  const list = [a, b, c, delayed];
  const queue = workQueue(list, list, "2026-03-10");
  assert.deepEqual(queue.blocked, new Set([b.id, delayed.id]));
  assert.equal(queue.next.id, c.id);
  assert.equal(projectAction(orbit, queue, []).label, c.title);
  const groups = projectTaskGroups(queue, "2026-03-10");
  assert.deepEqual(groups.overdue, [c, b, delayed]);
  assert.deepEqual(groups.blocked, [b, delayed]);
  assert.deepEqual(groups.doing, []);
  assert.equal(groups.open.length, 4);
  assert.equal(
    projectAction({ ...orbit, tracking: { depends: ["Core"] } }, queue, [
      { p: { name: "Core" }, finished: false },
    ]).name,
    "Core",
  );
  assert.equal(projectAction({ ...orbit, archived: true }, queue, []), undefined);
  a.completedAt = "2026-03-01T10:00:00Z";
  b.meta.stage = "doing";
  const changed = projectTaskGroups(workQueue(list, list, "2026-03-10"), "2026-03-10");
  assert.deepEqual(changed.doing, [b]);
  assert.deepEqual(changed.blocked, [delayed]);
  assert.deepEqual(changed.done, [a]);
  // An external prerequisite still blocks a task in this project.
  const outside = projectTaskGroups(workQueue([b], [b, { ...a, completedAt: null }], "2026-03-10"), "2026-03-10");
  assert.deepEqual(outside.blocked, [b]);
  assert.deepEqual(outside.doing, []);
  assert.equal(workQueue(list, list, "2026-03-10").next.id, b.id);
  assert.equal(
    attributeReadings([{ ...row, conflict: true, pathKeys: [project.directories[0].key] }], [project])[0]
      .project,
    "",
  );
});
