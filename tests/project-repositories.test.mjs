import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { moduleAt } from "./modules.mjs";

const { linkedRepositories, repositoryView } = await moduleAt("src/shared/project-repositories.ts");
const now = Date.now();
const project = {
  name: "Orbit",
  repository: "Team/Core",
  repositories: [
    "github.com/team/core",
    "bitbucket.org/team/client",
    "gitlab.com/team/core",
    "github.com/team/docs",
  ],
};

function item(kind, key, state = "open", detail = "", title = "Example") {
  return { kind, key, state, detail, title };
}

function source(name = "github", target = "team/core", items = []) {
  return {
    config: { id: randomUUID(), source: name, target, enabled: true, minutes: 15, label: "Orbit" },
    updated: now - 1000,
    checked: now,
    error: null,
    auth: "none",
    data: {
      items: name === "gitlab" ? items : [item("status", "status", "passed", "", target), ...items],
      warnings: [],
      summary: "Read",
    },
  };
}

function view(remote, sources, p = project, choice) {
  const link = linkedRepositories(p, sources).find((entry) => entry.remote === remote);
  assert.ok(link);
  return repositoryView(p, link, now, "auto", choice);
}

const gh = "github.com/team/core",
  gl = "gitlab.com/team/core",
  bb = "bitbucket.org/team/client";

test("Repository groups require the full canonical link and provider, and keep the project's own order", () => {
  const github = source("github", "TEAM/Core"),
    gitlab = source("gitlab"),
    bucket = source("bitbucket", "Team/client");
  const unrelated = [
    source("github", "another/core"),
    source("bitbucket", "team/core"),
    source("todoist", "team/core"),
  ];
  assert.deepEqual(linkedRepositories(project, unrelated), []);
  const links = linkedRepositories(project, [...unrelated, bucket, gitlab, github]);
  assert.deepEqual(
    links.map((r) => r.remote),
    [gh, bb, gl, "github.com/team/docs"],
  );
  assert.deepEqual(
    links.map((r) => r.readers),
    [[github], [bucket], [gitlab], []],
  );
  assert.equal(repositoryView(project, links[3], now, "auto").sample, undefined);
  assert.ok(repositoryView(project, links[0], now, "auto").sample);
  // A previously rendered link cannot show a sample after unlinking or changing the target.
  assert.equal(
    repositoryView({ ...project, repository: "", repositories: [] }, links[0], now, "auto").sample,
    undefined,
  );
  github.config.target = "team/other";
  assert.equal(repositoryView(project, links[0], now, "auto").sample, undefined);
});

test("Counts cover only sampled open work and distinct build outcomes. Dates are UTC, never the read time", () => {
  const github = source("github", "team/core", [
    item("issue", "open"),
    item("issue", "closed", "closed"),
    item("review", "pr"),
    item("build", "failed", "failed"),
    item("build", "success", "passed"),
    item("build", "running", "pending"),
    item("release", "release", "passed"),
    item("commit", "invalid", "closed", "2025-02-29"),
    item("commit", "future", "closed", "2999-01-01"),
    item("commit", "old", "closed", "2023-08-12"),
    item("commit", "new", "closed", "2024-01-02T00:45:00+02:00"),
  ]);
  github.data.warnings.push("Showing up to 50 issues.");
  const { sample: s, primary } = view(gh, [github]);
  assert.equal(primary.health.current, true);
  assert.equal(primary.health.needsAction, false);
  assert.deepEqual(
    [s.issues, s.reviews, s.runs, s.failed, s.pending, s.releases, s.commits, s.newest, s.partial],
    [1, 1, 3, 1, 1, 1, 4, "2024-01-01", false],
  );
  const bucket = source("bitbucket", "team/client", [item("commit", "first", "passed", "a134 · 2022-10-10")]);
  assert.equal(view(bb, [bucket]).sample.newest, "2022-10-10");
  bucket.data.items[1].detail = "a134";
  assert.equal(view(bb, [bucket]).sample.newest, undefined);
});

test("A missing or mismatched response identity never lends work to a linked project", () => {
  for (const [name, target, remote] of [
    ["github", "team/core", gh],
    ["bitbucket", "team/client", bb],
  ]) {
    const reader = source(name, target, [item("issue", "work")]);
    reader.data.items.push(item("status", "other", "passed", "", "team/renamed"));
    assert.equal(view(remote, [reader]).primary.access, "identity");
    assert.equal(view(remote, [reader]).sample, undefined);
    reader.data.items = [item("issue", "work")];
    assert.equal(view(remote, [reader]).sample, undefined);
    assert.equal(view(remote, [source(name, target + ".git")]).sample, undefined);
  }
});

test("GitLab verification and path reuse require the reviewed reader identity", () => {
  const a = "a".repeat(24),
    b = "b".repeat(24);
  const pin = { ...project, gitlabPins: [{ repository: gl, identity: a }] };
  const tracked = (identity) => {
    const lab = source("gitlab", "team/core", [item("issue", "work")]);
    lab.config.gitlabTracking = { milestones: false };
    lab.data.gitlabIdentity = identity;
    return lab;
  };
  const legacy = source("gitlab");
  assert.ok(view(gl, [legacy]).sample);
  assert.equal(view(gl, [legacy], pin).sample, undefined);
  const known = tracked(a),
    other = tracked(b);
  assert.equal(view(gl, [known]).primary.access, "review");
  assert.equal(view(gl, [tracked(undefined)], pin).primary.access, "verify");
  assert.equal(view(gl, [other], pin).sample, undefined);
  const conflict = view(gl, [other, known], pin);
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.primary.source, known);
  assert.equal(conflict.sample.issues, 1);
  assert.equal(view(gl, [known, other], pin, other.config.id).sample, undefined);
  known.updated = now - 2 * 86400000;
  assert.equal(view(gl, [known, legacy], pin).sample, undefined);
});

test("Different readers stay separate. Ties need a choice and the choice survives refresh without silent fallback", () => {
  const one = source("github", "TEAM/CORE", [item("issue", "one")]),
    two = source("github", "team/core", [item("review", "two")]);
  assert.equal(view(gh, [one, two]).sample, undefined);
  two.updated -= 1000;
  assert.equal(view(gh, [one, two]).sample.reviews, 0);
  const pinned = () => view(gh, [one, two], project, two.config.id);
  assert.equal(pinned().sample.reviews, 1);
  assert.equal(pinned().sample.issues, 0);
  two.config.enabled = false;
  assert.equal(pinned().sample, undefined);
  assert.equal(view(gh, [one], project, two.config.id).primary, undefined);
});

test("Unavailable work is distinct from a stale or partial sample. Duplicate IDs never inflate totals", () => {
  const issue = item("issue", "item"),
    duplicate = item("review", "ambiguous");
  const github = source("github", "team/core", [
    issue,
    { ...issue },
    duplicate,
    { ...duplicate, title: "Conflicting title" },
  ]);
  const read = () => view(gh, [github]);
  assert.deepEqual(read().sample.items, [github.data.items[0], issue]);
  assert.equal(read().sample.omitted, 1);
  assert.equal(read().sample.partial, true);
  github.data.items = [github.data.items[0], issue];
  github.data.warnings = ["Actions unavailable."];
  assert.equal(read().sample.partial, true);
  github.updated = now - 40 * 60_000;
  assert.equal(read().primary.health.current, false);
  assert.ok(read().sample);
  github.updated = now;
  github.error = "Network offline";
  assert.equal(read().primary.health.current, false);
  assert.ok(read().sample);
  github.auth = "needed";
  assert.equal(read().sample, undefined);
  github.auth = "none";
  github.error = null;
  github.config.enabled = false;
  assert.equal(read().sample, undefined);
  github.config.enabled = true;
  for (const invalid of [-1, 0, now + 120_000, null, NaN]) {
    github.updated = invalid;
    assert.equal(read().sample, undefined);
  }
  github.updated = now;
  github.data = null;
  assert.equal(read().sample, undefined);
});
