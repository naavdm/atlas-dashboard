import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile, chmod } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { providerConfig, liveRequest, context, readProviders } = await moduleAt("src/assistant/providers.ts");
const { VoiceLease } = await moduleAt("src/assistant/lease.ts");
const { delegations, voiceTool } = await moduleAt("src/assistant/voice.ts");
const { blank, legacyNotes } = await moduleAt("src/assistant/contracts.ts");
const { briefing, resolveProject } = await moduleAt("src/assistant/context.ts");
const project = uuid(),
  workspace = uuid(),
  route = {
    project,
    name: "Studio builder",
    profileId: "example",
    session: "studio_main",
    port: 4321,
    root: "/example/studio",
    keyEnv: "ATLAS_AGENT_KEY_BUILDER",
  };
const env = {
  ATLAS_ASSISTANT_WORKSPACE: workspace,
  ATLAS_ASSISTANT_AGENTS: JSON.stringify([route]),
  ATLAS_AGENT_KEY_BUILDER: "test-only",
  WORKSPACE_ATLAS_REALTIME_API_KEY: "test-only",
};
const setup = providerConfig(workspace, false, env);
const b = briefing(
  {
    revision: 2,
    projects: [
      {
        name: "Studio",
        id: project,
        milestones: [{ title: "Ship beta", done: false }],
        release: "Beta",
        target: null,
      },
      { name: "Archive", archived: true, milestones: [] },
      { name: "Studio Plus", id: uuid(), milestones: [], release: "", priority: "high", target: null },
    ],
    items: [{ project: "Studio", title: "Check demo", dueDate: "2020-05-01" }],
    reports: [
      {
        project: "Studio",
        agent: "Builder",
        summary: "Beta built",
        observedAt: "2026-03-01T10:00:00Z",
        blockers: ["Check staging"],
        evidence: ["Build log"],
        state: "accepted",
      },
      {
        project: "Studio",
        agent: "Builder",
        summary: "Not reviewed",
        observedAt: "2026-03-02T10:00:00Z",
        state: "pending",
      },
    ],
  },
  [
    {
      visible: true,
      events: [{ start: Date.now(), end: Date.now() + 60000, title: "Review", location: "hidden-address" }],
    },
  ],
  { sources: [{ config: { enabled: true }, data: { usage: [{ private: "hidden" }] } }] },
);
async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-journal-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
const command = (revision, command, id = uuid()) => ({ id, revision, command });
test("priorities use the tracker, accepted reports, due work and minimal calendar and usage projections", () => {
  assert.equal(b.projects.length, 2);
  assert.equal(b.projects[0].reason, "Reported blocker");
  assert.equal(b.projects[0].report.summary, "Beta built");
  assert.equal(b.usageSources, 1);
  assert.equal(b.due, 1);
  assert.equal(b.events[0].title, "Review");
  assert.doesNotMatch(JSON.stringify(b), /hidden|Not reviewed|Archive/);
  assert.equal(resolveProject(b, "Status of Studio Plus", project).name, "Studio Plus");
});
test("private credentials bind to exactly one installation and workspace and stay out of public configuration", async (t) => {
  const dir = await scratch(t),
    file = join(dir, "assistant-providers.json");
  await writeFile(file, JSON.stringify(env), { mode: 0o600 });
  if (process.getuid) {
    assert.deepEqual(await readProviders(dir, false), env);
    await chmod(file, 0o644);
    assert.deepEqual(await readProviders(dir, false), {});
  }
  assert.deepEqual(await readProviders(dir, true), {});
  assert.equal(providerConfig(workspace, true, env).config.voice, false);
  assert.equal(providerConfig(uuid(), false, env).targets.size, 0);
  assert.equal(
    providerConfig(workspace, false, { ...env, ATLAS_ASSISTANT_AGENTS: JSON.stringify([route, route]) })
      .targets.size,
    0,
  );
  assert.equal(
    providerConfig(workspace, false, {
      ...env,
      ATLAS_ASSISTANT_CHAT_URL: "https://other.invalid/v1/chat/completions",
      ATLAS_ASSISTANT_MODEL: "x",
    }).config.text,
    "",
  );
  assert.doesNotMatch(JSON.stringify(setup.config), /test-only|studio_main|example/);
  const state = blank();
  state.settings.profile = "Owner";
  assert.equal(context(state, b, project), "");
  state.settings.share = true;
  const sent = context(state, b, project);
  assert.match(sent, /Owner/);
  assert.doesNotMatch(sent, /hidden|test-only|Build log/);
});
test("durable journal, collision protection, stable project, concurrent writer and isolation", async (t) => {
  const dir = await scratch(t),
    journal = new Journal(dir, async () => b, setup);
  const request = command(0, { type: "remember", kind: "decision", text: "Do it on Tuesday", project });
  const first = await journal.change(request);
  assert.equal((await journal.change(request)).revision, 1);
  await assert.rejects(journal.change({ ...request, command: { ...request.command, text: "other" } }), {
    status: 409,
  });
  await assert.rejects(journal.change({ ...request, id: uuid() }), { status: 409 });
  await assert.rejects(
    journal.change(command(1, { type: "remember", kind: "note", project: uuid(), text: "oops" })),
    { status: 409 },
  );
  await assert.rejects(
    journal.change(command(1, { type: "remember", kind: "note", project, text: "<think>private</think>" })),
    { status: 400 },
  );
  await assert.rejects(
    journal.change(
      command(1, {
        type: "visual",
        kind: "image",
        title: "Bad",
        project,
        content: "data:image/svg+xml,<script/>",
      }),
    ),
    { status: 400 },
  );
  const watching = journal.wait(1);
  const results = await Promise.allSettled(
    ["today", "updates"].map((text) => journal.change(command(1, { type: "say", project, text }))),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal((await watching).changed, true);
  const reopened = new Journal(dir, async () => b, setup);
  assert.equal((await reopened.snapshot()).lines[0].id, first.lines[0].id);
  assert.equal((await new Journal(await scratch(t), async () => b, setup).snapshot()).lines.length, 0);
  assert.doesNotMatch(await readFile(join(dir, "assistant.json"), "utf8"), /test-only|hidden-address/);
});
test("voice tools have no approve, change settings, or arbitrary request operation", async (t) => {
  const journal = new Journal(await scratch(t), async () => b, setup);
  let s = await journal.change(command(0, { type: "settings", value: { ...blank().settings, share: true } }));
  const hooks = {
    get: () => s,
    refresh: async () => ({ ...s, call: "connected" }),
    stage: () => {},
    write: async (c) => (s = await journal.change(command(s.revision, c))),
  };
  await assert.rejects(voiceTool("approve", { project: "Studio" }, hooks, false));
  assert.equal(
    (await voiceTool("present", { project: "Studio" }, hooks, true)).state,
    "saved for when parked",
  );
  await voiceTool("draft", { project: "Studio", prompt: "Review the roadmap." }, hooks, false);
  assert.equal(s.jobs[0].status, "draft");
  assert.equal(s.visuals[0].steps[0].title, "Ship beta");
  assert.equal(s.lines[0].kind, "visual");
  let executions = 0;
  const outputs = [];
  const handle = delegations(
    (event) => outputs.push(event),
    async () => {
      executions++;
      return { ok: true };
    },
  );
  const message = (type, item) =>
    handle({ type: "response.event", delegation_id: "d", event: { type, item } });
  await message("response.created");
  const item = { type: "function_call", call_id: "once", name: "draft", arguments: "{}" };
  await message("response.output_item.done", item);
  await message("response.output_item.done", item);
  assert.equal(executions, 0);
  await message("response.completed");
  await message("response.completed");
  assert.equal(executions, 1);
  assert.equal(outputs.length, 2);
});
test("simulated Live transport enforces model, no storage, one call, force and unconfirmed shutdown retry", async (t) => {
  const dir = await scratch(t),
    file = join(dir, "lease.json");
  let now = 1000,
    failed = true,
    charged = 0;
  const send = async (url, init) => {
    assert.equal(init.redirect, "error");
    if (url.endsWith("/hangup")) return new Response(null, { status: failed ? 503 : 204 });
    const body = JSON.parse(init.body);
    assert.equal(body.session.store, false);
    assert.equal(body.session.model, "gpt-live-1.1");
    assert.equal(body.session.audio.output.voice, "stone");
    return Response.json({ session: { id: "call_test" }, transport: { type: "webrtc", sdp: "v=0 answer" } });
  };
  assert.equal(liveRequest("v=0", "", false, false).session.delegation, undefined);
  const lease = new VoiceLease(
      file,
      "test",
      async (seconds) => {
        charged += seconds;
      },
      send,
      () => now,
    ),
    id = uuid();
  const result = await lease.start(id, "v=0 offer", "", false, 5);
  assert.equal(result.until, 301000);
  await assert.rejects(lease.start(uuid(), "v=0", "", false, 5), { status: 409 });
  now += 20000;
  lease.beat(id, true);
  now += 26000;
  assert.throws(() => lease.beat(id, true), { status: 409 });
  assert.equal((await lease.stop(id)).ended, false);
  assert.equal(lease.state, "unconfirmed");
  failed = false;
  await lease.stop();
  assert.equal(lease.state, "");
  assert.equal(charged, 46);
  await writeFile(
    file,
    JSON.stringify({ id, remote: "call_test", start: now, until: now + 60000, ending: false }),
  );
  const recovery = new VoiceLease(
    file,
    "test",
    async () => {},
    send,
    () => now,
  );
  await recovery.recover();
  assert.equal(recovery.state, "");
  assert.equal(JSON.parse(await readFile(file, "utf8")), null);
});
test("simulated provider text request never sends project context by default, records usage, no replay", async (t) => {
  const cfg = providerConfig(workspace, false, {
    ...env,
    ATLAS_ASSISTANT_CHAT_URL: "http://127.0.0.1:8080/v1/chat/completions",
    ATLAS_ASSISTANT_MODEL: "example",
  });
  let requests = 0;
  const j = new Journal(
    await scratch(t),
    async () => b,
    cfg,
    async (_, options) => {
      requests++;
      assert.doesNotMatch(options.body, /Check demo|Ship beta|test-only/);
      return Response.json({
        choices: [{ message: { content: "Draft a plan" } }],
        usage: { total_tokens: 40 },
      });
    },
  );
  await j.change(command(0, { type: "settings", value: { ...blank().settings, text: true } }));
  const request = command(1, { type: "say", text: "Help", project });
  assert.equal((await j.change(request)).usage.tokens, 40);
  await j.change(request);
  assert.equal(requests, 1);
});
test("simulated Runs API verifies exact project, requires approval, streams tools, verifies receipt once", async (t) => {
  let submitted,
    posts = 0,
    complete = false;
  const journal = new Journal(
    await scratch(t),
    async () => b,
    setup,
    async (url, options) => {
      const path = new URL(url).pathname;
      if (path === "/health")
        return Response.json({
          profileId: route.profileId,
          sessionAwareRuns: true,
          submissionReconciliation: true,
        });
      if (path === "/v1/capabilities")
        return Response.json({
          goalRuns: {
            targets: [{ sessionId: route.session, projectRoot: route.root }],
            maxRunMinutes: 90,
            hardDeadline: true,
            projectBoundSubmission: true,
          },
          cooperativeStop: true,
        });
      if (path === "/v1/runs") {
        submitted = JSON.parse(options.body);
        posts++;
        return new Response();
      }
      if (path.endsWith("/events")) {
        complete = true;
        return new Response(
          'data: {"event":"tool.started","tool":"build","run_id":"run_a"}\n\ndata: [DONE]\n\n',
          { headers: { "Content-Type": "text/event-stream" } },
        );
      }
      if (path.startsWith("/workspace/submissions/"))
        return Response.json({
          request_id: submitted.request_id,
          session_id: route.session,
          run_id: "run_a",
          status: complete ? "completed" : "running",
          output: "Worker result",
        });
      throw Error();
    },
  );
  const draft = command(0, { type: "draft", minutes: 30, prompt: "Run tests", project });
  const {
    jobs: [job],
  } = await journal.change(draft);
  assert.equal(posts, 0);
  const work = command(1, { type: "work", action: "approve", id: job.id, digest: job.digest });
  await assert.rejects(journal.change({ ...work, command: { ...work.command, digest: "0".repeat(64) } }), {
    status: 409,
  });
  await journal.change(work);
  await journal.change(work);
  let snapshot = await journal.snapshot();
  for (let n = 0; n < 40 && snapshot.jobs[0].status !== "completed"; n++) {
    await new Promise((r) => setTimeout(r, 25));
    snapshot = await journal.snapshot();
  }
  assert.equal(posts, 1);
  assert.equal(submitted.input, "Run tests");
  assert.equal(submitted.project_root, route.root);
  assert.equal(snapshot.jobs[0].output, "Worker result");
  assert.match(snapshot.jobs[0].events.join(" "), /build started/);
  await assert.rejects(journal.change({ ...draft, id: uuid(), revision: snapshot.revision }), {
    status: 409,
  });
  const reviewed = await journal.change(
    command(snapshot.revision, {
      type: "review",
      id: job.id,
      outcome: "verified",
      note: "Inspected the result",
    }),
  );
  assert.equal(reviewed.jobs[0].review.outcome, "verified");
  assert.equal(reviewed.lines.at(-1).kind, "decision");
});
test("parked work, dependencies and pending reports follow tracker rules", () => {
  const dep = uuid();
  const result = briefing(
    {
      revision: 2,
      items: [],
      projects: [
        { id: dep, name: "Web", target: null, release: "", milestones: [{ title: "Ready", done: false }] },
        {
          id: project,
          name: "Studio",
          target: null,
          release: "",
          priority: "urgent",
          milestones: [],
          tracking: { status: "active", depends: ["Web"] },
        },
        {
          id: uuid(),
          name: "Parked",
          target: "2020-01-01",
          release: "",
          milestones: [],
          tracking: { status: "paused" },
        },
      ],
    },
    [],
    { sources: [] },
    Date.now(),
    { goals: [{ data: { project: "Studio", title: "Launch", archived: false } }] },
  );
  const focus = result.projects.find((v) => v.name === "Studio");
  assert.equal(focus.action, "Waiting on Web");
  assert.equal(focus.goals[0].title, "Launch");
  assert.equal(result.projects.at(-1).parked, true);
});
test("last call retrieval excludes today's open call and other projects", async () => {
  const old = uuid(),
    open = uuid();
  const s = {
    settings: { share: true },
    brief: b,
    call: "connected",
    lines: [
      { call: old, project, kind: "user", text: "Earlier" },
      { call: old, project: "outside", kind: "atlas", text: "Different project" },
      { call: open, project, kind: "user", text: "This call" },
    ],
  };
  const hooks = { get: () => s, refresh: async () => s };
  const r = await voiceTool("last_call", { project: "Studio" }, hooks, false, open);
  assert.deepEqual(r.lines, [{ role: "user", text: "Earlier" }]);
  s.settings.share = false;
  await assert.rejects(voiceTool("last_call", {}, hooks, false, open));
});
test("unverified destination never gets a prompt and a lost receipt never resubmits", async () => {
  const { fingerprint, worker } = await moduleAt("src/assistant/worker.ts");
  const job = {
    id: uuid(),
    project,
    minutes: 1,
    prompt: "review",
    digest: fingerprint(route, "review", 1),
    deadline: Date.now() + 60000,
  };
  let posts = 0,
    latest = {};
  const update = async (patch) => {
    latest = patch;
  };
  const reply = async (url) => {
    if (url.endsWith("/health"))
      return Response.json({
        profileId: route.profileId,
        sessionAwareRuns: true,
        submissionReconciliation: true,
      });
    if (url.endsWith("capabilities"))
      return Response.json({
        cooperativeStop: true,
        goalRuns: {
          targets: [{ sessionId: route.session, projectRoot: route.root }],
          maxRunMinutes: 90,
          hardDeadline: true,
          projectBoundSubmission: true,
        },
      });
    if (url.endsWith("/v1/runs")) posts++;
    throw Error("No response");
  };
  await worker(job, route, "test", "approve", update, async () => Response.json({ profileId: "other" }));
  assert.equal(latest.status, "blocked");
  assert.equal(posts, 0);
  await worker(job, route, "test", "approve", update, reply);
  assert.equal(latest.status, "uncertain");
  assert.equal(posts, 1);
  await worker(job, route, "test", "check", update, reply);
  assert.equal(latest.status, "uncertain");
  assert.equal(posts, 1);
});
test("single-image consent excludes unrelated notes, other images and project data", async (t) => {
  const cfg = providerConfig(workspace, false, {
    ...env,
    ATLAS_ASSISTANT_CHAT_URL: "http://127.0.0.1:8080/v1/chat/completions",
    ATLAS_ASSISTANT_MODEL: "example",
  });
  let requests = 0;
  const j = new Journal(
    await scratch(t),
    async () => b,
    cfg,
    async (_, options) => {
      requests++;
      const input = JSON.parse(options.body);
      assert.equal(input.messages.at(-1).content[1].type, "image_url");
      assert.doesNotMatch(options.body, /Check demo|Ship beta|test-only|Owner context/);
      return Response.json({
        choices: [{ message: { content: "A white dot" } }],
        usage: { total_tokens: 80 },
      });
    },
  );
  await j.change(
    command(0, {
      type: "settings",
      value: { ...blank().settings, text: true, share: true, profile: "Owner context" },
    }),
  );
  const content =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAgMBApWl31UAAAAASUVORK5CYII=";
  const {
    visuals: [v],
  } = await j.change(command(1, { type: "visual", kind: "image", project, title: "Picture", content }));
  const inspect = { type: "inspect", asset: v.id, project, question: "Which color?" };
  await assert.rejects(j.change(command(2, inspect)), { status: 400 });
  assert.equal(requests, 0);
  await j.change(command(2, { ...inspect, consent: true }));
  assert.equal(requests, 1);
  await j.change(command(4, { type: "remove", asset: v.id }));
  await assert.rejects(j.image(v.id), { status: 404 });
});
test("history is paged, private and independently recoverable", async (t) => {
  const dir = await scratch(t);
  const j = new Journal(dir, async () => b, setup);
  for (let i = 0; i < 3; i++)
    await j.change(
      command(i, {
        type: "import",
        project,
        notes: Array.from({ length: 50 }, (_, n) => "Record " + (n + 50 * i)),
      }),
    );
  const view = await j.snapshot();
  assert.equal(view.older, true);
  assert.equal(view.lines.length, 120);
  const page = await j.history(view.lines[0].id);
  assert.equal(page.older, false);
  assert.equal(page.lines.length, 30);
  assert.equal(page.lines[0].text, "Record 0");
  await assert.rejects(j.history(uuid()), { status: 409 });
  await j.change(command(view.revision, { type: "clear", confirm: "ERASE" }));
  await assert.rejects(j.history(view.lines[0].id), { status: 409 });
});
test("simulated call watchdog hangs up a vanished browser and a silent call, tolerating active conversation", async (t) => {
  const dir = await scratch(t);
  const closed = [Promise.withResolvers(), Promise.withResolvers()];
  const cleared = Promise.withResolvers();
  let settled = 0;
  let now = 1000,
    ends = 0;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const advance = (ms) => {
    now += ms;
    t.mock.timers.tick(ms);
  };
  const lease = new VoiceLease(
    join(dir, "call.json"),
    "example",
    async () => closed[settled++].resolve(),
    async (url) => {
      if (url.endsWith("/hangup")) {
        ends++;
        return new Response(null, { status: 204 });
      }
      return Response.json({
        session: { id: "simulated" },
        transport: { type: "webrtc", sdp: "v=0 answer" },
      });
    },
    () => now,
    () => {
      if (settled === 2 && !lease.state) cleared.resolve();
    },
  );
  await lease.start(uuid(), "v=0", "", false, 5);
  advance(25001);
  await closed[0].promise;
  assert.equal(ends, 1);
  const id = uuid();
  await lease.start(id, "v=0", "", false, 5);
  for (let n = 0; n < 6; n++) {
    advance(15000);
    lease.beat(id, true);
  }
  assert.equal(lease.state, "connected");
  for (let n = 0; n < 3; n++) {
    advance(15000);
    lease.beat(id, false);
  }
  advance(15001);
  await closed[1].promise;
  // Saving the meter precedes clearing the crash recovery record.
  await cleared.promise;
  assert.equal(settled, 2);
  assert.equal(ends, 2);
  assert.equal(lease.state, "");
});
test("migration accepts private call excerpts without replaying commands, tools or secrets", () => {
  const page = {
    source: "private-atlas-call-history",
    historicalDialogueOnly: true,
    sourceUrl: "https://example.invalid",
    call: { id: uuid(), coverage: "partial", startedAt: "2026-01-02T18:00:00Z" },
    lines: [{ role: "assistant", delta: "Ready", startMs: 200 }],
    job: { state: "approved" },
  };
  assert.deepEqual(legacyNotes(page), ["2026-01-02T18:00:00.200Z · Atlas · imported excerpt · Ready"]);
  assert.throws(() => legacyNotes({ ...page, source: "business" }));
  assert.throws(() =>
    legacyNotes({ ...page, lines: [{ role: "user", startMs: 0, delta: "<think>private</think>" }] }),
  );
  assert.throws(() => legacyNotes({ ...page, lines: [{ role: "tool", startMs: 0, delta: "run" }] }));
});
test("local decision recall finds commitments before older chatter, stays scoped and skips the model", async (t) => {
  const dir = await scratch(t);
  const local = providerConfig(workspace, false, {
    ATLAS_ASSISTANT_WORKSPACE: workspace,
    ATLAS_ASSISTANT_CHAT_URL: "http://127.0.0.1:8080/v1/chat/completions",
    ATLAS_ASSISTANT_MODEL: "test",
  });
  let calls = 0;
  const journal = new Journal(
    dir,
    async () => b,
    local,
    async () => {
      calls++;
      throw new Error("No outbound calls expected");
    },
  );
  let revision = 0;
  const send = async (c) => (await journal.change(command(revision++, c))).lines.at(-1)?.text;
  await send({ type: "remember", project, kind: "decision", text: "Ship on Thursday" });
  await send({ type: "remember", project: b.projects[1].key, kind: "decision", text: "Other project" });
  for (let i = 0; i < 6; i++) await send({ type: "say", project, text: "What’s next?" });
  const reply = await send({ type: "say", project, text: "What did we decide?" });
  assert.match(reply, /Ship on Thursday/);
  assert.doesNotMatch(reply, /What’s next|Other project/);
  await send({ type: "settings", value: { ...blank().settings, text: true } });
  assert.match(await send({ type: "say", project, text: "Show my saved decisions" }), /Ship on Thursday/);
  assert.match(await send({ type: "say", project, text: "What did we agree on?" }), /Ship on Thursday/);
  assert.match(await send({ type: "say", project, text: "Recall the previous call" }), /don’t have/);
  assert.equal(calls, 0);
});

test("spoken workflow sketches are proposed visuals, scoped, reusable and preserved after pagination", async (t) => {
  const dir = await scratch(t);
  const journal = new Journal(dir, async () => b, setup);
  let s = await journal.change(command(0, { type: "settings", value: { ...blank().settings, share: true } }));
  const hooks = {
    get: () => s,
    refresh: async () => ({ ...s, call: "connected" }),
    stage: () => {},
    write: async (c) => (s = await journal.change(command(s.revision, c))),
  };
  const draw = { project: "Studio", title: "Review loop", steps: ["Prepare", "Check", "Publish"], step: 2 };
  const tools = liveRequest("offer", "", false, true).session.delegation.responses.tools;
  assert(tools.find((t) => t.name === "sketch"));
  assert.equal(liveRequest("offer", "", false, false).session.delegation, undefined);
  assert.equal((await voiceTool("sketch", draw, hooks, true)).state, "saved for when parked");
  const asset = s.visuals[0].id;
  assert.deepEqual(
    s.visuals[0].steps.map((x) => x.title),
    draw.steps,
  );
  assert.equal(s.views[asset].step, 2);
  assert.equal(s.jobs.length, 0);
  assert.equal(s.visuals[0].kind, "concept");
  assert.equal((await voiceTool("sketch", draw, hooks, false)).state, "displayed");
  assert.equal(s.visuals.length, 1);
  assert((await voiceTool("sketch", { ...draw, steps: ["A", "B"] }, hooks, false)).error);
  for (const args of [
    { steps: ["x"] },
    { step: 4 },
    { steps: ["123", "A\nB"] },
    { steps: Array(9).fill("step") },
    { steps: ["Prepare", "<think>private</think>"] },
  ])
    await assert.rejects(voiceTool("sketch", { ...draw, title: "Alternative", ...args }, hooks, false));
  await voiceTool("sketch", { ...draw, title: "Improved path", step: 3 }, hooks, false);
  await voiceTool(
    "present",
    { project: "Studio", title: "Review loop", step: 1, compare: "Improved path" },
    hooks,
    false,
  );
  assert.equal(s.views[asset].compare, s.visuals[1].id);
  assert.equal(s.views[asset].step, 1);
  await assert.rejects(voiceTool("present", { project: "Studio", title: draw.title, step: 4 }, hooks, false));
  await assert.rejects(voiceTool("present", { project: "Studio Plus", title: draw.title }, hooks, false));
  await assert.rejects(hooks.write({ type: "show", project, frame: { ...s.views[asset], step: 4 } }));
  const snapshot = s.views[asset];
  for (let i = 0; i < 3; i++)
    await hooks.write({
      type: "import",
      project,
      notes: Array.from({ length: 42 }, (_, n) => "Note " + i + "-" + n),
    });
  const restored = await new Journal(dir, async () => b, setup).snapshot();
  assert.equal(
    restored.lines.some((l) => l.frame),
    false,
  );
  assert.deepEqual(restored.views[asset], snapshot);
  assert.equal((await voiceTool("brief", { project: "Studio" }, hooks, false)).visuals[0].focusedStep, 1);
  assert.equal((await hooks.write({ type: "remove", asset })).views[asset], undefined);
});

test("voice keeps previous pins and updates only the requested name", async (t) => {
  const journal = new Journal(await scratch(t), async () => b, setup);
  let s = await journal.change(command(0, { type: "settings", value: { ...blank().settings, share: true } }));
  const hooks = {
    get: () => s,
    refresh: async () => ({ ...s, call: "connected" }),
    stage: () => {},
    write: async (c) => (s = await journal.change(command(s.revision, c))),
  };
  const content =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAgMBApWl31UAAAAASUVORK5CYII=";
  await hooks.write({ type: "visual", kind: "image", project, title: "Picture", content });
  const show = (props) =>
    voiceTool("present", { project: "Studio", title: "Picture", ...props }, hooks, false);
  await show({ x: 20, y: 25, label: "Start" });
  await show({ x: 81, y: 72, label: "Finish" });
  await show({ x: 65, y: 34, label: "Start" });
  await show({ point: "Finish" });
  const f = s.views[s.visuals[0].id];
  assert.equal(f.marks.length, 2);
  assert.equal(f.marks.find((m) => m.label === "Start").x, 65);
  assert.equal(f.x, 81);
  assert.equal(f.zoom, 2);
  await assert.rejects(show({ step: 1 }));
});
test("local setup diagnosis separates absent, unsafe, invalid, unlinked and configured files without echoing content", async (t) => {
  const { loadProviderSetup, providerConfig: configure } = await moduleAt("src/assistant/providers.ts");
  const dir = await scratch(t),
    file = join(dir, "assistant-providers.json");
  const read = async (id = workspace, preview = false) => {
    const { values, issue } = await loadProviderSetup(dir, preview);
    const config = configure(id, preview, values, false, issue).config;
    assert.doesNotMatch(
      JSON.stringify(config),
      /test-only|faulty|providerfile|privatefoo|ATLAS_AGENT|WORKSPACE_ATLAS/,
    );
    return config;
  };
  assert.equal((await read()).setup.file, "absent");
  await writeFile(file, "{faulty-providerfile", { mode: 0o600 });
  if (!process.getuid) {
    assert.equal((await read()).setup.file, "access");
    return;
  }
  assert.equal((await read()).setup.file, "invalid");
  await writeFile(file, JSON.stringify({ ...env, extra: { privatefoo: true } }));
  assert.equal((await read()).setup.file, "invalid");
  await writeFile(file, JSON.stringify(env));
  assert.equal((await read()).setup.file, "matched");
  assert.equal((await read()).voice, true);
  assert.equal((await read(workspace, true)).setup.file, "preview");
  const other = await read(uuid());
  assert.equal(other.setup.file, "unlinked");
  assert.equal(other.voice, false);
  assert.deepEqual(other.agents, {});
  await chmod(file, 0o644);
  assert.equal((await read()).setup.file, "access");
  assert.equal((await read()).voice, false);
});
test("local setup flags malformed routes, voice keys and invalid loopback ports without attempting an account check", () => {
  const invalid = {
    ...env,
    WORKSPACE_ATLAS_REALTIME_API_KEY: "  ",
    ATLAS_ASSISTANT_AGENTS: "[invalid",
    ATLAS_ASSISTANT_CHAT_URL: "http://127.0.0.1:99999/v1/chat/completions",
    ATLAS_ASSISTANT_MODEL: "test",
  };
  const broken = providerConfig(workspace, false, invalid).config;
  assert.equal(broken.text, "");
  assert.equal(broken.voice, false);
  assert.equal(broken.setup.textProblem, true);
  assert.equal(broken.setup.voiceProblem, true);
  assert.equal(broken.setup.agentsProblem, true);
  const hidden = providerConfig(uuid(), false, invalid).config;
  assert(!hidden.setup.textProblem && !hidden.setup.agentsProblem && !hidden.setup.voiceProblem);
  const desktop = providerConfig(workspace, false, env, false, undefined, true);
  assert.equal(desktop.config.setup.desktop, true);
  assert(!desktop.config.voice && !desktop.live);
  const loop = providerConfig(workspace, false, {
    ...invalid,
    ATLAS_ASSISTANT_CHAT_URL: "http://127.0.0.1:8080/v1/chat/completions",
  }).config;
  assert(!loop.setup.textProblem && loop.text.includes("127.0.0.1"));
});
