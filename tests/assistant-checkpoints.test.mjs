import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { worker, fingerprint } = await moduleAt("src/assistant/worker.ts");
const { WorkPicks, publicResult, trail, workIntent, workRows, successor } = await moduleAt(
  "src/assistant/checkpoints.ts",
);
const { providerConfig, liveRequest } = await moduleAt("src/assistant/providers.ts");
const { voiceTool } = await moduleAt("src/assistant/voice.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
const { blank, book } = await moduleAt("src/assistant/contracts.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const project = uuid(),
  other = uuid(),
  workspace = uuid();
const configuredTarget = {
  project,
  name: "Builder",
  profileId: "example",
  session: "studio_main",
  port: 4582,
  root: "/example/studio",
  keyEnv: "ATLAS_AGENT_KEY_BUILDER",
};
const configure = (route = configuredTarget) =>
  providerConfig(workspace, false, {
    ATLAS_ASSISTANT_WORKSPACE: workspace,
    ATLAS_ASSISTANT_AGENTS: JSON.stringify([route]),
    ATLAS_AGENT_KEY_BUILDER: "test-only",
  });
const target = configure().targets.get(project);
const brief = briefing(
  {
    revision: 1,
    items: [],
    projects: [
      { id: project, name: "Studio" },
      { id: other, name: "Website" },
    ].map((p) => ({
      ...p,
      release: "Beta",
      target: null,
      milestones: [{ title: "Check changes", done: false }],
    })),
  },
  [],
  { sources: [] },
);
const request = (revision, command, id = uuid()) => ({ id, revision, command });
const draft = (prompt = "Check prototype", rest = {}) => ({
  type: "draft",
  project,
  prompt,
  minutes: 120,
  ...rest,
});
const mutation = (j, action) => ({ type: "work", action, id: j.id, digest: j.digest });
const completed = (rest = {}) => ({
  id: uuid(),
  agent: "Builder",
  project,
  name: "Studio",
  at: Date.now() - 4000,
  minutes: 120,
  prompt: "Unshared instructions",
  digest: fingerprint(target, "Unshared instructions", 120),
  status: "completed",
  run: "run_original",
  session: "actual",
  events: [new Date().toISOString() + " · search completed"],
  output: "Original response",
  ...rest,
});
const reviewed = (rest = {}) =>
  completed({ review: { at: Date.now(), outcome: "follow_up", note: "Private review note" }, ...rest });
async function scratch(t, jobs = []) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-checkpoints-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "assistant.json"), JSON.stringify(book.parse({ ...blank(), jobs })), {
    mode: 0o600,
  });
  return dir;
}
const health = { profileId: "example", sessionAwareRuns: true, submissionReconciliation: true };
const receipt = (j, rest = {}) => ({
  request_id: j.id,
  session_id: target.session,
  runtime_session_id: "actual",
  run_id: j.run,
  status: "completed",
  ...rest,
});
const offline = async () => {
  throw Error("unexpected network");
};
test("an unsent checkpoint can be paused across a restart and cannot be approved while paused", async (t) => {
  const dir = await scratch(t);
  let requests = 0;
  const host = () =>
    new Journal(
      dir,
      async () => brief,
      configure(),
      async () => {
        requests++;
        throw Error();
      },
    );
  const a = host(),
    drafted = await a.change(request(0, draft())),
    j = drafted.jobs[0];
  const pause = request(1, mutation(j, "pause"));
  await a.change(pause);
  const b = host();
  const s = await b.change(pause);
  assert.equal(s.jobs[0].status, "paused");
  assert.equal(s.revision, 2);
  for (const action of ["approve", "pause", "check", "stop"])
    await assert.rejects(b.change(request(2, mutation(j, action))), { status: 409 });
  await assert.rejects(b.change(request(2, draft())), { status: 409 });
  const ready = await b.change(request(2, mutation(j, "resume")));
  assert.equal(ready.jobs[0].status, "draft");
  assert.equal(requests, 0);
  const device = { check: () => {}, models: true, work: false };
  await assert.rejects(deviceAction({}, b, device, true, "", request(3, mutation(j, "pause"))), {
    status: 403,
  });
  await b.change(request(3, mutation(j, "pause")));
  assert.equal((await b.change(request(4, mutation(j, "discard")))).jobs[0].status, "discarded");
  assert.equal(requests, 0);
});
test("owner review enables one successor on the same destination only, surviving a restart and retries", async (t) => {
  const first = completed(),
    dir = await scratch(t, [first]);
  const a = new Journal(dir, async () => brief, configure(), offline);
  const next = draft("Check mobile navigation", { previous: first.id });
  await assert.rejects(a.change(request(0, next)), { status: 409 });
  await a.change(request(0, { type: "review", id: first.id, outcome: "follow_up", note: "Recheck mobile" }));
  for (const changes of [{ thread: uuid() }, { browser: uuid() }, { project: other }, { previous: uuid() }])
    await assert.rejects(a.change(request(1, { ...next, ...changes })), { status: 409 });
  const moved = new Journal(dir, async () => brief, configure({ ...target, root: "/other" }), offline);
  await assert.rejects(moved.change(request(1, next)), { status: 409 });
  const c = request(1, next);
  await a.change(c);
  const b = new Journal(dir, async () => brief, configure(), offline);
  const s = await b.change(c);
  assert.equal(s.jobs.length, 2);
  const second = successor(s.jobs, s.jobs[0]);
  assert.equal(second.prompt, next.prompt);
  assert.equal(second.status, "draft");
  assert.deepEqual(
    trail(s.jobs, second).map((j) => j.id),
    [first.id],
  );
  assert(!second.deadline && !second.run);
  await assert.rejects(b.change(request(2, { ...next, prompt: "Competitor" })), { status: 409 });
  await b.change(request(2, mutation(second, "discard")));
  const after = await b.change(request(3, next));
  assert.equal(after.jobs.length, 3);
  assert.equal(successor(after.jobs, first).id, after.jobs[2].id);
});
test("failed and cancelled jobs can only be followed up, never marked verified", async (t) => {
  for (const status of ["failed", "cancelled", "uncertain", "waiting_for_approval"]) {
    const first = completed({ status });
    const dir = await scratch(t, [first]);
    const a = new Journal(dir, async () => brief, configure(), offline);
    const review = { type: "review", id: first.id, outcome: "verified", note: "Check results" };
    await assert.rejects(a.change(request(0, review)), { status: 409 });
    const next = request(0, { ...review, outcome: "follow_up" });
    if (["failed", "cancelled"].includes(status)) assert((await a.change(next)).jobs[0].review);
    else await assert.rejects(a.change(next), { status: 409 });
  }
});
test("local agent questions select bounded views with exact projects, fresh receipts and no side effects", () => {
  const s = { brief };
  assert.deepEqual(workIntent("What's still running?", s, project), { project, view: "active" });
  assert.deepEqual(workIntent("What are my agents working on across all projects?", s, project), {
    project: "",
    view: "all",
  });
  assert.deepEqual(workIntent("Show the latest agent result for Studio", s, ""), {
    project,
    view: "results",
  });
  assert(workIntent("Show agent work for Stud", s, "").error);
  assert.equal(workIntent("Approve the latest draft", s, ""), undefined);
  const a = completed(),
    b = completed({ status: "queued", at: a.at - 5000 }),
    c = completed({ project: other }),
    d = completed({ status: "discarded" });
  assert.deepEqual(workRows([a, b, c, d], project, "all"), [b, a]);
  assert.deepEqual(workRows([a, b, c, d], project, "results"), [a]);
});
test("voice reads scoped receipts and offers temporary follow-up handles without exposing source IDs or raw prompts", async () => {
  const j = reviewed();
  const s = {
    ...blank(),
    call: "connected",
    config: configure().config,
    brief,
    jobs: [
      j,
      completed({ project: other, output: "Not Studio" }),
      completed({ codex: { thread: uuid() }, output: "Hidden Codex" }),
      completed({ browser: { thread: uuid() }, output: "Hidden browser" }),
    ],
  };
  s.settings.share = true;
  const id = uuid(),
    writes = [];
  const hooks = {
    get: () => s,
    refresh: async () => s,
    workPicks: new WorkPicks(),
    write: async (c) => {
      writes.push(c);
      return s;
    },
    stage: () => {},
  };
  const ask = (name, args) => voiceTool(name, args, hooks, true, id);
  const query = { project: "Studio", view: "results" };
  const hidden = await ask("work_status", query);
  assert.equal(hidden.matching, 1);
  assert(!JSON.stringify(hidden).includes("Original response"));
  s.settings.shareResults = true;
  const answer = await ask("work_status", query),
    row = answer.entries[0];
  assert.equal(row.result, "Original response");
  assert.deepEqual(row.tools, ["search completed"]);
  for (const forbidden of [
    j.id,
    j.prompt,
    j.run,
    j.review.note,
    "Hidden browser",
    "Hidden Codex",
    "Not Studio",
  ])
    assert(!JSON.stringify(answer).includes(forbidden));
  assert.equal(writes.length, 0);
  const follow = {
    project: "Studio",
    prompt: "Verify accessibility",
    continueFrom: row.continueFrom,
    minutes: 90,
  };
  for (const changes of [
    { project: "Website" },
    { destination: "Builder" },
    { minutes: 900 },
    { continueFrom: uuid() },
    { approve: true },
  ])
    assert((await ask("draft", { ...follow, ...changes })).error);
  assert.equal(writes.length, 0);
  const saved = await ask("draft", follow);
  assert.equal(saved.linkedToReview, true);
  assert.deepEqual(writes, [{ ...draft(follow.prompt, { previous: j.id, minutes: 90 }), originCall: id }]);
  hooks.workPicks = new WorkPicks();
  assert((await ask("draft", follow)).error);
  assert.equal(writes.length, 1);
  const tools = liveRequest("offer", "notes", true, true).session.delegation.responses.tools;
  assert(tools.find((t) => t.name === "work_status"));
  assert(!tools.some((t) => ["approve", "stop", "resume", "pause"].includes(t.name)));
});
test("work lookups limit excerpts, filter private markers, require connector consent and reject bad page requests", () => {
  const s = {
    ...blank(),
    brief,
    jobs: Array.from({ length: 6 }, () => completed({ output: "x".repeat(900) })),
  };
  const picks = new WorkPicks();
  assert.equal(picks.read(s, {}).matching, 0);
  s.settings.share = s.settings.shareResults = true;
  const first = picks.read(s, {});
  assert.equal(first.nextPage, 2);
  assert.equal(first.entries.length, 4);
  assert.equal(first.entries[0].result.length, 800);
  assert(first.entries[0].excerpt);
  assert.equal(picks.read(s, { page: 2 }).entries.length, 2);
  for (const q of [{ page: 0 }, { page: 1.2 }, { view: "private" }, { project: "Unknown" }, { send: true }])
    assert(picks.read(s, q).error);
  assert.equal(publicResult("details <scratchpad>hidden</scratchpad>"), "[private content omitted]");
  assert.equal(publicResult("x".repeat(15000) + " password: my-test-secret"), "[private content omitted]");
  assert.equal(publicResult("x".repeat(12000)).length, 12000);
  assert(publicResult("x".repeat(12000), true).endsWith("[truncated]"));
});
test("stop verifies the original request, session and run before sending and cannot override completion", async () => {
  for (const mode of ["wrong-request", "wrong-run", "wrong-session", "finished", "active"]) {
    const j = completed({ status: "running", deadline: Date.now() + 60000 });
    let stops = 0,
      latest = {};
    await worker(
      j,
      target,
      "example",
      "stop",
      async (patch) => Object.assign(latest, patch),
      async (url, init) => {
        const path = new URL(url).pathname;
        if (path === "/health") return Response.json(health);
        if (path === "/workspace/submissions/" + j.id)
          return Response.json(
            receipt(j, {
              status: mode === "finished" ? "completed" : stops ? "cancelled" : "running",
              ...(mode === "wrong-request"
                ? { request_id: uuid() }
                : mode === "wrong-run"
                  ? { run_id: "run_other" }
                  : mode === "wrong-session"
                    ? { runtime_session_id: "someone-else" }
                    : {}),
            }),
          );
        if (path === "/v1/runs/run_original/stop" && init.method === "POST") {
          stops++;
          return Response.json({});
        }
        throw Error("Unexpected route");
      },
    );
    assert.equal(stops, mode === "active" ? 1 : 0);
    assert.equal(
      latest.status,
      mode === "finished" ? "completed" : mode === "active" ? "cancelled" : "uncertain",
    );
  }
});
test("restart after the deadline can reconcile a completed job and persist a long original reply without resubmitting", async (t) => {
  const j = completed({ status: "running", deadline: Date.now() - 10000, output: undefined });
  const dir = await scratch(t, [j]),
    requests = [];
  const host = new Journal(
    dir,
    async () => brief,
    configure(),
    async (url, init) => {
      requests.push(init.method);
      if (url.endsWith("/health")) return Response.json(health);
      if (url.endsWith("/" + j.id)) return Response.json(receipt(j, { output: "A".repeat(22000) }));
      throw Error();
    },
  );
  await host.snapshot();
  for (let i = 0; i < 60; i++) {
    const saved = book.parse(JSON.parse(await readFile(join(dir, "assistant.json"), "utf8")));
    if (saved.jobs[0].status === "completed") break;
    await new Promise((r) => setTimeout(r, 20));
  }
  const result = (await host.snapshot()).jobs[0];
  assert.equal(result.status, "completed");
  assert.equal(result.output.length, 12000);
  assert(result.output.endsWith("[truncated]"));
  assert.deepEqual(requests, ["GET", "GET"]);
});
test("only worker updates may pass during call setup, and never during approval, profile or privacy edits", async (t) => {
  const first = completed({ status: "running", deadline: Date.now() + 60000, output: undefined });
  const dir = await scratch(t, [first]);
  const startRevision = 7,
    starts = [];
  const settings = { ...blank().settings, voice: true, share: true };
  const state = { ...blank(), revision: startRevision, settings, jobs: [first] };
  await writeFile(join(dir, "assistant.json"), JSON.stringify(book.parse(state)));
  const cfg = providerConfig(workspace, false, {
    ATLAS_ASSISTANT_WORKSPACE: workspace,
    WORKSPACE_ATLAS_REALTIME_API_KEY: "fixture-only",
    ATLAS_ASSISTANT_AGENTS: JSON.stringify([target]),
    ATLAS_AGENT_KEY_BUILDER: "test-only",
  });
  const host = new Journal(
    dir,
    async () => brief,
    cfg,
    async (url, options) => {
      if (url.endsWith("/health")) return Response.json(health);
      if (url.endsWith("/" + first.id))
        return Response.json(receipt(first, { output: "Screen check passed" }));
      if (url.endsWith("/hangup")) return new Response(null, { status: 204 });
      if (url.endsWith("/live/sessions")) {
        starts.push(JSON.parse(options.body));
        return Response.json({
          session: { id: "call_test" },
          transport: { type: "webrtc", sdp: "v=0 answer" },
        });
      }
      throw Error("Unexpected request");
    },
  );
  const before = await host.snapshot();
  assert.equal(before.revision, startRevision);
  for (let i = 0; i < 60 && (await host.snapshot()).jobs[0].status !== "completed"; i++)
    await new Promise((r) => setTimeout(r, 20));
  const later = await host.snapshot();
  assert.equal(later.jobs[0].status, "completed");
  assert(later.revision > startRevision);
  assert(!("workerOnlySince" in later));
  const launch = {
    type: "start",
    project,
    id: uuid(),
    offer: "v=0 offer",
    revision: startRevision,
    driving: true,
  };
  await assert.rejects(host.call({ ...launch, revision: startRevision - 1 }), { status: 409 });
  await assert.rejects(host.call({ ...launch, revision: later.revision + 1 }), { status: 409 });
  await assert.rejects(
    host.change(
      request(startRevision, { type: "review", id: first.id, outcome: "verified", note: "Stale review" }),
    ),
    { status: 409 },
  );
  assert.equal(starts.length, 0);
  assert.equal((await host.call(launch)).answer, "v=0 answer");
  assert.equal(starts.length, 1);
  assert(!JSON.stringify(starts).includes("Screen check passed"));
  await host.call({ type: "end", id: launch.id, tail: [] });
  const ended = await host.snapshot();
  await host.change(request(ended.revision, { type: "settings", value: { ...settings, share: false } }));
  await assert.rejects(host.call({ ...launch, id: uuid(), revision: ended.revision }), { status: 409 });
  await assert.rejects(host.call({ ...launch, id: uuid() }), { status: 409 });
  assert.equal(starts.length, 1);
});
test("approval changes require a bound receipt, stay observable across restart and never expose the request", async () => {
  for (const gap of ["connected", "already waiting", "missed", "unconfirmed", "wrong session"]) {
    const j = completed({ status: "running", deadline: Date.now() + 60000, output: undefined });
    const updates = [],
      events = [];
    let reads = 0,
      streams = 0;
    const frame = (event) =>
      "data: " +
      JSON.stringify({
        event,
        run_id: j.run,
        tool: "render",
        details: "private approval payload",
      }) +
      "\r\n\r\n";
    await worker(
      j,
      target,
      "fixture",
      "check",
      async (p, e) => {
        if (p.status) updates.push(p.status);
        if (e) events.push(e);
      },
      async (url, options) => {
        const path = new URL(url).pathname;
        assert.equal(options.method, "GET");
        if (path === "/health") return Response.json(health);
        if (path === "/workspace/submissions/" + j.id) {
          reads++;
          const waiting =
            (gap === "already waiting" && reads <= 2) ||
            (gap === "missed" && reads === 2) ||
            (gap === "connected" && reads === 3);
          if (gap === "wrong session" && reads >= 2)
            return Response.json(receipt(j, { session_id: "unrelated", status: "waiting_for_approval" }));
          return Response.json(
            receipt(j, {
              status: waiting
                ? "waiting_for_approval"
                : reads >= (gap === "connected" ? 5 : gap === "unconfirmed" ? 3 : 4)
                  ? "completed"
                  : "running",
            }),
          );
        }
        if (path === "/v1/runs/run_original/events") {
          streams++;
          const start =
            gap === "connected"
              ? frame("run.started") + frame("approval.request")
              : gap === "unconfirmed"
                ? frame("approval.request")
                : ": connected\n\n";
          return new Response(
            start + ": keepalive\n\n".repeat(10) + frame("tool.completed").repeat(8) + frame("run.completed"),
            { headers: { "Content-Type": "text/event-stream" } },
          );
        }
        throw Error("Unexpected route");
      },
    );
    assert.equal(streams, 1);
    assert.deepEqual(
      updates,
      gap === "wrong session"
        ? ["running", "uncertain"]
        : gap === "unconfirmed"
          ? ["running", "completed"]
          : [
              ...(gap === "already waiting" ? [] : ["running"]),
              "waiting_for_approval",
              "running",
              "completed",
            ],
    );
    assert(!events.join("").includes("private approval payload"));
    assert(reads <= 5);
  }
});
