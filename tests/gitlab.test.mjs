import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID as id } from "node:crypto";
import { isolated } from "./local.mjs";
import { gitlabFixture, hidden } from "./gitlab-fixture.mjs";
import { moduleAt } from "./modules.mjs";

const { connectedMilestones, milestoneKey, progress } = await moduleAt("src/shared/tracking.ts");
const { gitlabMatches, verifiedGitlab, pinGitlab } = await moduleAt("src/shared/gitlab.ts");
const { commitsInView } = await moduleAt("src/shared/repository-activity.ts");
const { sourceHealth } = await moduleAt("src/shared/status-checks.ts");
const { remote } = await moduleAt("src/integrations/remote.ts");
const make = (extra = {}) => ({
  source: "gitlab",
  label: "GitLab",
  target: "team/app",
  id: id(),
  minutes: 0,
  enabled: true,
  gitlabTracking: { milestones: true },
  ...extra,
});
const repo = "gitlab.com/team/app";
const project = (proof) => ({
  name: "Release",
  repository: "team/app",
  color: "mint",
  cover: null,
  target: null,
  milestones: [],
  release: "",
  links: [],
  ...pinGitlab({}, repo, proof.gitlab.project),
  tracking: { method: "github", github: proof },
});
const save = (send, revision, row, code = 200) =>
  send(
    "projects",
    {
      action: "saveProject",
      requestId: id(),
      expectedRevision: revision,
      previous: revision ? row.name : null,
      project: row,
    },
    code,
  );
const local = async (t, state = {}) => {
  const { query, calls } = gitlabFixture(state);
  t.mock.method(globalThis, "fetch", query);
  const api = await isolated(t);
  const sync = async (config, action = "connect", code = 200) => {
    const token = action === "connect" && state.private ? hidden : undefined;
    const result = await api.send("connections", { action, config, token }, code);
    assert(!JSON.stringify(result).includes(hidden), "Sensitive fixture value escaped");
    return result.sources?.[0];
  };
  return { ...api, sync, calls };
};
const reads = ["project", "issues", "reviews", "commits"];

test("opt-in is per reader, defaults to existing GitLab calls and never follows extra pagination without consent", async (t) => {
  const state = { verified: false };
  const { sync, calls, send, restart } = await local(t, state);
  const cfg = make({ gitlabTracking: undefined });
  const first = await sync(cfg);
  assert(!first.error, first.error);
  assert.deepEqual(calls.splice(0), ["issues", "reviews"]);
  assert(!first.data.gitlabIdentity);
  assert(gitlabMatches({}, first));
  await restart();
  assert.equal((await send("connections")).sources.length, 1);
  assert.deepEqual(calls, []);
  state.verified = true;
  cfg.gitlabTracking = { milestones: false };
  const more = await sync(cfg, "edit");
  assert(!more.error, more.error);
  assert.deepEqual(calls.splice(0), reads);
  assert.match(verifiedGitlab(more), /^[0-9a-f]{24}$/);
  assert.deepEqual(more.data.milestones, []);
  assert(!gitlabMatches({}, more));
  assert.equal(more.data.items[0].key, first.data.items[0].key, "Keep imported issue identity stable");
  const commits = commitsInView([more], Date.UTC(2026, 2, 2), true);
  assert.equal(commits.length, 1);
  assert.equal(commits[0].day, "2026-03-02");
  assert.equal(commits[0].item.title, "Commit ab12ab12");
  assert.equal(commitsInView([first], Date.now(), false).length, 0);
  assert.match(more.data.summary, /1 open issue.*1 merge request.*1 recent commit/);
  const pin = pinGitlab({}, repo, verifiedGitlab(more));
  assert(gitlabMatches(pin, more));
  assert(!gitlabMatches(pin, first));
  assert(!gitlabMatches(pin, { ...more, updated: Date.now() - 2 * 86400000 }));
  assert(!gitlabMatches(pin, { ...more, error: "Offline" }));
  state.verified = false;
  cfg.gitlabTracking = undefined;
  const less = await sync(cfg, "edit");
  assert(!less.error, less.error);
  assert.deepEqual(calls.splice(0), ["issues", "reviews"]);
  assert(!less.data.gitlabIdentity);
  assert(!gitlabMatches(pin, less));
  await sync(make({ target: "TEAM/APP" }), "connect", 409);
  await sync(make({ source: "github" }), "connect", 400);
  for (const title of ["ANY", "None", "x".repeat(121), "a\nb"])
    await sync(make({ gitlabTracking: { milestones: true, title } }), "connect", 400);
  assert.deepEqual(calls, []);
});

test("visible GitLab issues are paged by numeric identity, distinct across group, project and GitHub", async (t) => {
  const title = "R&D + Docs / v2";
  const config = make({ target: "team/nested/app", gitlabTracking: { milestones: true, title } });
  const state = {
    private: true,
    path: config.target,
    actualPath: config.target.toUpperCase(),
    filter: title,
    title,
    total: 500,
    closed: 301,
    groups: true,
  };
  const { sync, calls } = await local(t, state);
  const source = await sync(config);
  assert(!source.error, source.error);
  assert.deepEqual(calls, [...reads, "proof:1", "proof:2", "proof:3", "proof:4", "proof:5"]);
  const [a, b] = source.data.milestones;
  assert.equal(a.gitlab.group, false);
  assert.equal(b.gitlab.group, true);
  assert.equal(a.closed, 151);
  assert.equal(a.open, 99);
  assert.equal(b.closed, 150);
  assert.equal(b.open, 100);
  assert.equal(a.gitlab.reader, config.id);
  assert.equal(a.gitlab.project, source.data.gitlabIdentity);
  assert.notEqual(a.identity, b.identity);
  const gh = { ...a, gitlab: undefined };
  assert.notEqual(milestoneKey(gh), milestoneKey(a));
  assert.equal(connectedMilestones([source]).size, 2);
  assert.equal(connectedMilestones([{ ...source, config: { ...config, source: "github" } }]).size, 0);
  assert.equal(connectedMilestones([{ ...source, config: { ...config, id: id() } }]).size, 0);
  assert.equal(connectedMilestones([{ ...source, data: { ...source.data, milestones: [gh] } }]).size, 0);
  assert.equal(connectedMilestones([{ ...source, updated: Date.now() - 90000000 }]).size, 0);
});

test("pagination, source, sorting and ownership anomalies withhold every percentage", async (t) => {
  const state = { total: 101 };
  const { query, calls } = gitlabFixture(state);
  t.mock.method(globalThis, "fetch", query);
  const bad = {
    total: ({ headers }) => delete headers["x-total"],
    next: ({ headers }) => (headers["x-next-page"] = ""),
    page: ({ headers }) => (headers["x-page"] = "2"),
    per: ({ headers }) => (headers["x-per-page"] = "500"),
    pages: ({ headers }) => (headers["x-total-pages"] = "3"),
    host: ({ headers }) => (headers.link = headers.link.replace("gitlab.com", "example.invalid")),
    swapped: ({ headers }) => (headers.link = headers.link.replace("state=all", "state=opened")),
    duplicate: ({ headers }) =>
      (headers.link = headers.link.replace("milestone=Any", "milestone=Any&milestone=Any")),
    loop: ({ headers }) => (headers.link = headers.link.replace("page=2&", "page=1&")),
    short: ({ rows }) => rows.pop(),
    identifier: ({ rows }) => (rows[0].id = 0),
    dupe: ({ rows }) => (rows[1].id = rows[0].id),
    number: ({ rows }) => (rows[1].iid = rows[0].iid),
    moved: ({ rows }) => rows[0].project_id++,
    task: ({ rows }) => (rows[0].issue_type = "task"),
    state: ({ rows }) => (rows[0].state = "merged"),
    time: ({ rows }) => rows.reverse(),
    orphan: ({ rows }) => (rows[0].milestone = null),
    mixed: ({ rows }) => (rows[0].milestone.group_id = 72),
    crossRepo: ({ rows }) => rows[0].milestone.project_id++,
    conflicting: ({ rows }) => (rows[1].milestone.title = "Renamed"),
    sameOwner: ({ rows }) => rows[1].milestone.id++,
    changedTotal: ({ headers, page }) => {
      if (page === 2) headers["x-total"] = "99";
    },
    crossPage: ({ rows, page }) => {
      if (page === 2) rows[0].id = 891203;
    },
  };
  for (const [label, mutate] of Object.entries(bad)) {
    calls.length = 0;
    state.mutate = mutate;
    const payload = await remote(make());
    assert.deepEqual(payload.milestones, [], label);
    assert.match(payload.warnings.join(" "), /couldn’t be verified/, label);
    assert.deepEqual(calls.slice(0, 5), [...reads, "proof:1"]);
    assert(calls.length <= 6);
  }
  state.mutate = undefined;
  state.total = 501;
  calls.length = 0;
  assert.match((await remote(make())).warnings.join(" "), /More than 500/);
  assert.deepEqual(calls, [...reads, "proof:1"]);
  state.total = 0;
  assert.match((await remote(make())).warnings.join(" "), /No visible issues/);
  state.total = 101;
  state.mutate = ({ rows }) => {
    for (const row of rows) {
      row.milestone.id = row.iid + 800;
      row.milestone.iid = row.iid;
    }
  };
  assert.match((await remote(make())).warnings.join(" "), /More than 100 milestones/);
  state.mutate = undefined;
  state.total = 4;
  state.filter = "New name";
  const filtered = await remote(make({ gitlabTracking: { milestones: true, title: state.filter } }));
  assert.deepEqual(filtered.milestones, []);
});

test("only current verified evidence controls progress. Missing or partial pages pause it and recover on a verified refresh", async (t) => {
  const state = {};
  const { sync, send, restart } = await local(t, state);
  const config = make();
  const first = await sync(config);
  const proof = first.data.milestones[0];
  const initial = project(proof);
  const forged = { ...proof, gitlab: undefined };
  await save(send, 0, { ...initial, tracking: { method: "github", github: forged } }, 409);
  await save(send, 0, { ...initial, gitlabPins: [] }, 400);
  await save(send, 0, { ...initial, ...pinGitlab({}, repo, "a".repeat(24)) }, 409);
  const claims = { method: "github", github: { ...proof, title: "Wrong", closed: 400 } };
  const saved = await save(send, 0, { ...initial, tracking: claims });
  assert.equal(saved.projects[0].tracking.github.closed, 3);
  assert.equal(saved.projects[0].tracking.github.title, "Launch");
  assert.equal(saved.history[0].percent, 75);
  const check = async (expected) => {
    const row = (await send("todos")).projects[0];
    assert.equal(row.repository, "team/app", "The primary GitHub repository remains untouched");
    assert.equal(row.gitlabPins[0].identity, proof.gitlab.project);
    assert.equal(row.tracking.github.gitlab.reader, config.id);
    assert.equal(!!row.tracking.github.gitlab.paused, expected === null);
    assert.equal(progress(row, []).value, expected);
    return row;
  };
  await restart();
  state.closed = 2;
  await sync(config);
  await check(50);
  state.mutate = ({ headers }) => delete headers.link && delete headers["x-next-page"];
  const partial = await sync(config);
  assert(!partial.error, partial.error);
  assert.match(partial.data.warnings.join(" "), /couldn’t be verified/);
  assert.equal(sourceHealth(partial, Date.now()).label, "Partial read");
  const paused = await check(null);
  assert.equal(paused.tracking.github.closed, 2, "Keep last known counts");
  const waiting = await send("todos");
  await sync(config);
  assert.equal((await send("todos")).revision, waiting.revision, "Do not repeat a pause event");
  state.mutate = undefined;
  await sync(config);
  await check(50);
  state.milestone = 521016;
  state.closed = 4;
  const newer = (await sync(config)).data.milestones[0];
  const old = await check(null);
  assert.notEqual(newer.identity, proof.identity);
  const update = await save(send, (await send("todos")).revision, {
    ...old,
    tracking: { method: "github", github: newer },
  });
  assert.equal(update.history[0].percent, 100);
  await check(100);
  await sync({ ...config, enabled: false }, "edit");
  await check(null);
  await sync(config, "edit");
  await check(100);
  await sync({ ...config, gitlabTracking: { milestones: false } }, "edit");
  await check(null);
});

test("repository path reuse, removed/re-added readers and legacy pin removal require an explicit rebind", async (t) => {
  const state = { private: true };
  const { sync, send, restart, calls } = await local(t, state);
  const config = make();
  const a = await sync(config);
  await save(send, 0, project(a.data.milestones[0]));
  const first = (await send("todos")).projects[0];
  await save(send, 1, { ...first, gitlabPins: undefined });
  assert.equal((await send("todos")).projects[0].gitlabPins[0].identity, verifiedGitlab(a));
  await restart();
  assert.equal((await send("connections")).sources[0].auth, "needed");
  state.id = 874222;
  calls.length = 0;
  const rejected = await sync(config);
  assert.match(rejected.error, /identity changed/);
  assert.deepEqual(calls, ["project"]);
  const paused = (await send("todos")).projects[0];
  assert.equal(progress(paused, []).value, null);
  assert.equal(gitlabMatches(paused, rejected), false);
  await send("connections", { action: "remove", id: config.id });
  const next = make();
  state.closed = 1;
  const other = await sync(next);
  assert.notEqual(verifiedGitlab(other), verifiedGitlab(a));
  assert.equal(gitlabMatches(paused, other), false);
  assert.equal(progress((await send("todos")).projects[0], []).value, null);
  const latest = other.data.milestones[0];
  const changed = await save(send, (await send("todos")).revision, project(latest));
  assert.equal(gitlabMatches(changed.projects[0], other), true);
  assert.equal(progress(changed.projects[0], []).value, 25);
  await send("connections", { action: "remove", id: next.id });
  const dropped = (await send("todos")).projects[0];
  assert.equal(progress(dropped, []).value, null);
  const same = await sync(make());
  assert.equal(gitlabMatches(dropped, same), true);
  assert.notEqual(same.config.id, latest.gitlab.reader);
  assert.equal(progress((await send("todos")).projects[0], []).value, null);
  const rebound = await save(send, (await send("todos")).revision, project(same.data.milestones[0]));
  assert.equal(progress(rebound.projects[0], []).value, 25);
});

test("device restore keeps pinned identity, portable imports keep reviewed counts as history without credentials", async (t) => {
  const state = {};
  const { sync, send, restart } = await local(t, state);
  const config = make();
  const s = await sync(config);
  await save(send, 0, project(s.data.milestones[0]));
  const archive = await send("portable");
  const exported = JSON.stringify(archive);
  for (const marker of [
    hidden,
    "Examine release docs",
    "Review update",
    "Commit ab12ab12",
    '"project_id":874221',
    '"id":521012',
  ])
    assert(!exported.includes(marker));
  const snapshot = await send("recovery", { action: "snapshot", label: "GitLab release" });
  await send("connections", { action: "remove", id: config.id });
  const restored = await send("recovery", { action: "restore", id: snapshot.id });
  const endpoint = (kind, id) => "/api/workspace/atlas/owner/" + kind + "/" + id;
  state.id = 874225;
  const rejected = await send(endpoint("connections", restored.id), { action: "connect", config });
  assert.match(rejected.sources[0].error, /identity changed/);
  const imported = await send(endpoint("recovery", restored.id), { action: "import", archive });
  await restart();
  const offline = (await send(endpoint("todos", imported.id))).projects[0];
  assert.equal(offline.tracking.github.closed, 3);
  assert.equal(progress(offline, []).value, null);
  assert.deepEqual((await send(endpoint("connections", imported.id))).sources, []);
});

test("private read failures and changed ownership never return partial proof as current", async (t) => {
  const state = { private: true };
  const { query } = gitlabFixture(state);
  t.mock.method(globalThis, "fetch", query);
  for (const failure of [
    { owner: 874220 },
    { reviewOwner: 874220 },
    { actualPath: "moved/app" },
    { failure: 401 },
    { failure: 404 },
    { issuesDenied: true },
    { historyDenied: 401 },
    { historyDenied: 429 },
  ]) {
    Object.assign(state, failure);
    await assert.rejects(
      () => remote(make(), hidden),
      (error) => !String(error.message).includes(hidden),
    );
    for (const key of Object.keys(failure)) delete state[key];
  }
  state.commitsDenied = state.reviewsDenied = true;
  const available = await remote(make(), hidden);
  assert.deepEqual(
    available.items.map((i) => i.kind),
    ["issue"],
  );
  assert.match(available.warnings.join(" "), /commits unavailable/);
  assert.match(available.warnings.join(" "), /Merge requests unavailable/);
  assert.equal(available.milestones.length, 1);
  assert(!JSON.stringify(available).includes(hidden));
  state.historyDenied = 403;
  const denied = await remote(make(), hidden);
  assert.equal(denied.milestones.length, 0);
  assert.match(denied.warnings.join(" "), /couldn’t be verified/);
});

test("a rate limit on the optional issue read prevents retries across a restart", async (t) => {
  const state = { historyDenied: 429 };
  const { sync, restart, calls } = await local(t, state);
  const config = make();
  const row = await sync(config);
  assert(row.retryAt > Date.now() + 1000000);
  assert.match(row.error, /rate limiting/);
  assert.deepEqual(calls.splice(0), [...reads, "proof:1"]);
  await restart();
  const cooling = await sync(config);
  assert(cooling.retryAt >= row.retryAt);
  assert.deepEqual(calls, []);
});
