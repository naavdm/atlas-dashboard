import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { sourceHealth, statusRows, currentHost, failedChecks } = await moduleAt("src/shared/status-checks.ts");
const { commitDay, commitsInView } = await moduleAt("src/shared/repository-activity.ts");
const { kumaSummary, tailSummary, prometheus } = await moduleAt("src/integrations/monitoring.ts");
const { dockerSummary } = await moduleAt("src/integrations/docker.ts");
const { homeAssistant } = await moduleAt("src/integrations/local-services.ts");
const now = Date.parse("2026-03-01T00:02:04Z");
const source = (name, data) => ({
  config: { source: name, enabled: true, minutes: 15 },
  updated: now,
  checked: now,
  auth: "none",
  error: null,
  data: { items: [], warnings: [], ...data },
});
test("planning and integration review agree on incomplete and old calendar snapshots",()=>{
 for (const id of ["googleCalendar","outlook"]) {
   const row=source(id,{calendar:[]});
   assert.equal(read(row).needsAction,false);
   assert.equal(read(source(id,{})).label,"No event list");
   assert.equal(read(source(id,{calendar:[],warnings:["one omitted"]})).label,"Partial calendar");
   assert.equal(sourceHealth({...row,updated:now-1800001},now,"manual").label,"Check calendar");
   assert.equal(sourceHealth({...row,updated:now-1800001},now,"slow").needsAction,false);
   assert.equal(sourceHealth({...row,updated:now+60001},now,"manual").label,"Check calendar");
   assert.equal(read({...row,auth:"needed"}).label,"Reconnect");
   assert.equal(read({...row,error:"Offline"}).label,"Refresh delayed");
 }
});
test("surface stale files, partial task lists and gaps in usage coverage without flagging optional Codex details",()=>{
 assert.equal(read(source("todoist",{warnings:["Project names unavailable."]})).label,"Partial task list");
 assert.equal(read(source("agentFeed",{agent:{at:new Date(now-86400001).toISOString()}})).label,"Old snapshot");
 assert.equal(read(source("agentFeed",{agent:{at:new Date(now).toISOString()}})).label,"Connected");
 assert.equal(read(source("claude",{coverage:{skipped:2}})).label,"Partial usage");
 assert.equal(read(source("codex",{coverage:{skipped:2}})).label,"Connected");
 assert.equal(read(source("codex",{countersPartial:true})).label,"Partial usage");
 assert.equal(read(source("hermes",{coverage:{conflicts:1}})).label,"Partial usage");
});
const site = (code) =>
  source("site", {
    items: [
      {
        state: code >= 200 && code < 400 ? "passed" : "failed",
        detail: "HTTP " + code + " · 15 ms",
      },
    ],
  });
const read = (s) => sourceHealth(s, now);

test("HTTP outcomes are independent of transport, permissions, cached readings and manual refresh", () => {
  const row = site(503);
  const alert = read(row);
  assert.equal(alert.state, "connected");
  assert.equal(alert.label, "HTTP 503");
  assert.equal(alert.current, true);
  assert.equal(alert.needsAction, true);
  assert.equal(read(site(304)).needsAction, false);
  assert.equal(read(site(405)).notice.failed, true);
  for (const [failure, state] of [
    [{ auth: "needed" }, "reconnect"],
    [{ error: "Failed" }, "delayed"],
    [{ updated: null, data: null, checked: null }, "pending"],
    [{ updated: now - 1800001 }, "stale"],
    [{ error: "Provider is waiting", retryAt: now + 600000 }, "delayed"],
  ]) {
    const health = read({ ...row, ...failure });
    assert.equal(health.state, state);
    assert(!health.current);
    assert(!health.notice);
    assert(health.needsAction);
  }
  const paused = { ...row, config: { ...row.config, enabled: false } };
  assert(!read(paused).needsAction);
  const old = { ...row, updated: now - 86400001 };
  assert.equal(sourceHealth(old, now, "manual").label, "Last known");
  assert.equal(sourceHealth({ ...site(200), updated: now - 3600000 }, now, "slow").current, true);
  const rows = [site(200), paused, { ...row, data: null, updated: null }, row];
  assert.deepEqual(
    statusRows(rows, now).map((i) => i.row),
    [rows[3], rows[2], rows[0], rows[1]],
  );
  assert.equal(rows[0].data.items[0].state, "passed");
});

test("Host freshness is bounded for automatic, slow, manual and future-dated samples", () => {
  assert(currentHost(now - 60000, now));
  assert(!currentHost(now - 60001, now));
  assert(currentHost(now - 300000, now, "slow"));
  assert(!currentHost(now - 300001, now, "slow"));
  assert(!currentHost(now - 60001, now, "manual"));
  assert(!currentHost(now + 60001, now));
  assert(!currentHost(NaN, now));
});

test("The Tailscale control connection is separate from known and unknown peer states", () => {
  const status = (BackendState, Online) =>
    read(
      source(
        "tailscale",
        tailSummary({
          BackendState,
          Self: { Online },
          Peer: { private: {}, other: { Online: false } },
        }),
      ),
    );
  assert.equal(status("Running", true).needsAction, false);
  assert.equal(status("Running", false).notice.failed, true);
  for (const [state, label] of [
    ["Starting", "Starting"],
    ["NeedsLogin", "Sign in"],
    ["NeedsMachineAuth", "Approval needed"],
    ["Stopped", "Stopped"],
    ["Running", "State unknown"],
  ]) {
    const h = status(state);
    assert.equal(h.label, label);
    assert.equal(h.needsAction, true);
    assert.equal(h.notice.failed, false);
  }
});

test("Non-binary outcomes on local monitors do not imply failures", async () => {
  const docker = (State) => source("docker", dockerSummary([{ Id: "c1", Names: ["/fixture"], State }]));
  assert.equal(read(source("docker", dockerSummary([]))).needsAction, false);
  for (const state of ["exited", "paused", "running", "created"]) assert(!read(docker(state)).needsAction);
  for (const state of ["restarting", "dead"]) assert(read(docker(state)).notice.failed);
  const entity = async (target, state) => {
    const warnings = [];
    return read(
      source("homeassistant", {
        warnings,
        ...(await homeAssistant({
          target,
          warnings,
          get: async () => ({ entity_id: target, state }),
        })),
      }),
    );
  };
  assert(!(await entity("sensor.demo", "0")).needsAction);
  assert(!(await entity("automation.demo", "off")).needsAction);
  assert((await entity("sensor.demo", "unavailable")).notice.failed);
  assert.equal((await entity("sensor.demo", "unknown")).label, "Unknown reading");
});

test("Kuma and Prometheus distinguish explicit failures from absent, partial and unsettled readings", async () => {
  const kuma = (status) =>
    read(
      source(
        "kuma",
        kumaSummary(
          { publicGroupList: [{ monitorList: [{ id: 1, name: "Mirror" }] }] },
          { heartbeatList: { 1: status === undefined ? [] : [{ status }] } },
          "https://status.example.org/status/test",
        ),
      ),
    );
  assert(!kuma(1).needsAction);
  assert(kuma(0).notice.failed);
  for (const code of [2, 3, undefined]) assert.equal(kuma(code).label, "Incomplete");
  const scrape = async (values, warn = false) => {
    const warnings = [];
    return read(
      source("prometheus", {
        warnings,
        ...(await prometheus({
          warnings,
          get: async () => ({
            status: "success",
            warnings: warn ? ["detail"] : [],
            data: {
              resultType: "vector",
              result: values.map((v) => ({ metric: { job: "demo" }, value: [1, v] })),
            },
          }),
        })),
      }),
    );
  };
  assert(!(await scrape(["1"])).needsAction);
  assert.equal((await scrape([])).label, "No readings");
  assert.equal((await scrape(["1"], true)).label, "Incomplete");
  assert.equal((await scrape(["1", "NaN"])).label, "Incomplete");
  assert((await scrape(["1", "0"])).notice.failed);
});

test("Website failures are de-duplicated against history and omit unknowns, paused or opted-out history", () => {
  const row = site(503);
  row.config.history = true;
  row.updated = now + 1;
  row.observations = [
    ["failed", now],
    ["unknown", now - 1000],
    ["success", now - 2000],
    ["failed", now - 3000],
  ].map(([result, at]) => ({ at: new Date(at).toISOString(), result }));
  assert.deepEqual(failedChecks(row), [now, now - 3000]);
  assert.deepEqual(failedChecks({ ...row, data: null, updated: null, checked: null }), [now, now - 3000]);
  assert.deepEqual(failedChecks({ ...row, error: "Timeout", checked: now + 60000 }), [now, now - 3000]);
  row.config.history = false;
  assert.deepEqual(failedChecks(row), [now]);
  row.config.enabled = false;
  assert.deepEqual(failedChecks(row), []);
});

test("A past failed workflow does not imply a failed repository connection. Missing optional access stays visible", () => {
  const git = source("github", { items: [{ kind: "build", state: "failed" }] });
  assert(!read(git).needsAction);
  assert.deepEqual(failedChecks(git), []);
  git.data.warnings = ["Showing up to 50 recently updated issues and pull requests."];
  assert(!read(git).needsAction);
  git.data.warnings = ["Actions unavailable."];
  assert.equal(read(git).label, "Partial read");
  assert(!read(git).notice.failed);
  assert(read(source("gitlab", { warnings: ["Merge requests unavailable."] })).needsAction);
  assert(read(source("bitbucket", { warnings: ["Commit history unavailable. Check access."] })).needsAction);
});

test("Repository activity uses UTC dates for GitHub and Bitbucket across leap days, offsets, hashes and week boundaries", () => {
  assert.equal(commitDay("2024-02-29T23:30:59.012345-04:00"), "2024-03-01");
  assert.equal(commitDay("2026-03-01T01:00:00+02:00"), "2026-02-28");
  assert.equal(commitDay("2026-01-02"), "2026-01-02");
  for (const value of [
    undefined,
    null,
    0,
    "0000",
    "2026-02-29",
    "2026-03-01T03:04:05",
    "2026-12-01T23:10:01Zx",
    "not-a-date",
  ])
    assert.equal(commitDay(value), "");
  const git = (name, details) =>
    source(name, { items: details.map((detail) => ({ kind: "commit", detail })) });
  const muted = git("github", ["2026-03-01"]);
  muted.config.enabled = false;
  const rows = [
    git("github", ["2026-02-26", "", "2026-02-22"]),
    git("bitbucket", ["zz · 2026-02-23", "cc · 2026-03-02", "aa · 2026-03-01", "hash"]),
    muted,
  ];
  assert.deepEqual(
    commitsInView(rows, now, true).map((r) => r.day),
    ["2026-03-01", "2026-02-26", "2026-02-23"],
  );
  assert.deepEqual(
    commitsInView(rows, now, false).map((r) => r.day),
    ["2026-03-02", "2026-03-01", "2026-02-26", "2026-02-23", "2026-02-22", "", ""],
  );
});
