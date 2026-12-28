import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { moduleAt } from "./modules.mjs";
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { providerConfig } = await moduleAt("src/assistant/providers.ts");
const { voiceTool } = await moduleAt("src/assistant/voice.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
const { blank } = await moduleAt("src/assistant/contracts.ts");
const { worker, fingerprint } = await moduleAt("src/assistant/worker.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");

const project = uuid(),
  workspace = uuid();
const input = { project, name: "Studio" };
const target = {
  project,
  name: "Builder",
  profileId: "secret_profile",
  root: "/unpublished/project",
  session: "secret_session",
  keyEnv: "ATLAS_AGENT_KEY_BUILDER",
  port: 5389,
};
const env = {
  ATLAS_ASSISTANT_WORKSPACE: workspace,
  ATLAS_ASSISTANT_AGENTS: JSON.stringify([target]),
  ATLAS_AGENT_KEY_BUILDER: "test-credential",
  WORKSPACE_ATLAS_REALTIME_API_KEY: "fixture",
};
const command = (revision, command) => ({ id: uuid(), revision, command });
async function example(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), "atlas-agent-check-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const data = briefing(
    {
      items: [],
      projects: [
        {
          id: project,
          name: input.name,
          release: "Beta",
          target: null,
          milestones: [{ title: "Sign off", done: false }],
        },
      ],
    },
    [],
    { sources: [] },
  );
  const health = { profileId: target.profileId, sessionAwareRuns: true, submissionReconciliation: true };
  const policy = {
    cooperativeStop: true,
    goalRuns: {
      targets: [{ sessionId: target.session, projectRoot: target.root }],
      hardDeadline: true,
      maxRunMinutes: 15,
      projectBoundSubmission: true,
    },
  };
  const calls = [],
    tools = [];
  const behavior = {};
  const send = async (url, init) => {
    if (url.endsWith("/hangup")) return new Response(null, { status: 204 });
    if (url === "https://api.openai.com/v1/live/sessions") {
      tools.push(JSON.parse(init.body).session.delegation.responses.tools.map((t) => t.name));
      return Response.json({ session: { id: "synthetic" }, transport: { type: "webrtc", sdp: "v=0 test" } });
    }
    const u = new URL(url);
    calls.push({ url, init });
    if (behavior.before) await behavior.before(u.pathname);
    if (behavior.reply) return behavior.reply();
    if (u.pathname === "/health") return Response.json(health);
    if (u.pathname === "/v1/capabilities") return Response.json(policy);
    throw Error("No other routes expected");
  };
  const journal = new Journal(
    root,
    async () => data,
    providerConfig(workspace, false, { ...env, ...options }),
    send,
  );
  const settings = async (enable = true, share = true) =>
    journal.change(
      command((await journal.snapshot()).revision, {
        type: "settings",
        value: { ...blank().settings, voice: true, share, shareAgentChecks: enable },
      }),
    );
  const start = async (id = uuid(), allow = true) => {
    await journal.call(
      {
        type: "start",
        id,
        driving: true,
        offer: "v=0 test",
        revision: (await journal.snapshot()).revision,
        project,
      },
      undefined,
      allow,
    );
    return id;
  };
  return { journal, behavior, health, policy, calls, tools, settings, start, send, data };
}
test("owner checks make two authenticated reads without sending job data or changing the workspace", async (t) => {
  const { journal: j, calls } = await example(t);
  const before = await j.snapshot();
  const result = await j.checkAgent(input);
  assert.equal(result.state, "matched");
  assert.equal(result.maxMinutes, 15);
  assert(Number.isSafeInteger(result.at));
  assert.deepEqual(Object.keys(result).sort(), ["at", "maxMinutes", "state"]);
  assert.deepEqual(
    calls.map((c) => c.url),
    ["http://127.0.0.1:5389/health", "http://127.0.0.1:5389/v1/capabilities"],
  );
  for (const { init } of calls) {
    assert.equal(init.method, "GET");
    assert.equal(init.headers.Authorization, "Bearer test-credential");
    assert.equal(init.redirect, "error");
    assert.equal(init.body, undefined);
  }
  const after = await j.snapshot();
  for (const key of ["jobs", "usage", "lines", "revision"]) assert.deepEqual(before[key], after[key]);
});
test("caller cannot select a URL, a different workspace, renamed project or paused destination", async (t) => {
  const { journal: j, data, calls } = await example(t);
  for (const body of [
    { ...input, port: 34 },
    { ...input, url: "http://example.invalid" },
    { ...input, session: target.session },
    { ...input, project: "" },
  ])
    await assert.rejects(j.checkAgent(body), { status: 400 });
  await assert.rejects(j.checkAgent({ ...input, project: uuid() }), { status: 409 });
  await assert.rejects(j.checkAgent({ ...input, name: "Other" }), { status: 409 });
  data.projects[0].parked = true;
  await assert.rejects(j.checkAgent(input), { status: 409 });
  assert.equal(calls.length, 0);
  const foreign = await example(t, { ATLAS_ASSISTANT_WORKSPACE: uuid() });
  await assert.rejects(foreign.journal.checkAgent(input), { status: 409 });
  assert.equal(foreign.calls.length, 0);
});
test("safe errors distinguish access, wrong profile and unavailable receipts before capability reads", async (t) => {
  const { journal: j, calls, health, behavior } = await example(t);
  health.submissionReconciliation = false;
  assert.equal((await j.checkAgent(input)).state, "receipts");
  health.profileId = "wrong";
  assert.equal((await j.checkAgent(input)).state, "identity");
  for (const code of [401, 403, 302, 503, 200]) {
    behavior.reply = () => new Response("private response test-credential", { status: code });
    const result = await j.checkAgent(input);
    assert.equal(result.state, [401, 403].includes(code) ? "access" : "unavailable");
    assert(!JSON.stringify(result).includes("private"));
  }
  behavior.reply = () => Response.json({ text: "a".repeat(130000) });
  assert.equal((await j.checkAgent(input)).state, "unavailable");
  assert(calls.every((c) => c.url.endsWith("/health")));
});
test("a valid check never replaces approval-time checks of the exact destination, controls and time limit", async (t) => {
  const { journal: j, calls, policy, send } = await example(t);
  const g = policy.goalRuns;
  assert.equal((await j.checkAgent(input)).state, "matched");
  const approval = async (minutes) => {
    const job = {
      project,
      id: uuid(),
      session: target.session,
      minutes,
      prompt: "Review",
      deadline: Date.now() + 60000,
      digest: fingerprint(target, "Review", minutes),
    };
    const updates = [];
    await worker(
      job,
      target,
      "test-credential",
      "approve",
      (patch, event) => updates.push({ patch, event }),
      send,
    );
    assert.equal(updates.at(-1)?.patch.status, "blocked");
    assert(!JSON.stringify(updates).includes("secret_session"));
    assert(calls.every((c) => c.init.method === "GET"));
  };
  await approval(16);
  for (const change of [
    { hardDeadline: false },
    { projectBoundSubmission: false },
    { maxRunMinutes: 0 },
    { maxRunMinutes: 1.5 },
  ]) {
    policy.goalRuns = { ...g, ...change };
    assert.equal((await j.checkAgent(input)).state, "controls");
    await approval(5);
  }
  policy.goalRuns = g;
  policy.cooperativeStop = false;
  assert.equal((await j.checkAgent(input)).state, "controls");
  policy.cooperativeStop = true;
  const [exact] = g.targets;
  for (const targets of [
    [],
    [exact, exact],
    [{ ...exact, projectRoot: "/other" }],
    [{ ...exact, sessionId: "different" }],
  ]) {
    g.targets = targets;
    assert.equal((await j.checkAgent(input)).state, "target");
    await approval(5);
  }
});
test("a slow check cannot block a conversation, run twice, or outlive a project change", async (t) => {
  const { journal: j, calls, data, behavior } = await example(t);
  const started = Promise.withResolvers(),
    hold = Promise.withResolvers();
  behavior.before = async () => {
    started.resolve();
    await hold.promise;
  };
  const test = j.checkAgent(input);
  await started.promise;
  await assert.rejects(j.checkAgent(input), { status: 429 });
  await j.change(command(0, { type: "remember", kind: "note", project, text: "A parallel question" }));
  assert.equal((await j.snapshot()).lines.at(-1).text, "A parallel question");
  data.projects[0].name = "Changed";
  hold.resolve();
  await assert.rejects(test, { status: 409 });
  assert.equal(calls.length, 1);
});
test("live checks need explicit sharing and a current call, with repeat protection and no new grants during a call", async (t) => {
  const { journal: j, calls, tools, settings, start } = await example(t);
  const read = (id) => j.call({ type: "agentCheck", id, request: input });
  await assert.rejects(settings(true, false), { status: 400 });
  await settings(false);
  const off = await start();
  assert(!tools.at(-1).includes("check_agent"));
  await assert.rejects(read(off), { status: 403 });
  await j.lease.stop(off);
  await settings();
  const limited = await start(uuid(), false);
  assert(!tools.at(-1).includes("check_agent"));
  await assert.rejects(read(limited), { status: 403 });
  await j.lease.stop(limited);
  const id = await start();
  assert(tools.at(-1).includes("check_agent"));
  assert.equal(calls.length, 0);
  await assert.rejects(read(uuid()), { status: 403 });
  assert.equal((await read(id)).state, "matched");
  await assert.rejects(read(id), { status: 429 });
  await j.lease.stop(id);
  await assert.rejects(read(id), { status: 403 });
  assert.equal(calls.length, 2);
});
test("a paired browser needs both grants and control of the same call, even if it knows the project", async (t) => {
  const { journal: j, settings, start, calls } = await example(t);
  await settings();
  const id = await start();
  const device = uuid(),
    reg = { owns: (call, author) => call === id && author === device };
  const action = (access, path = "/call") =>
    deviceAction(reg, j, { check() {}, id: device, models: true, work: true, ...access }, true, path, {
      type: "agentCheck",
      id,
      request: input,
    });
  await assert.rejects(action({}, "/agent/check"), { status: 403 });
  for (const a of [{ work: false }, { models: false }, { id: uuid() }])
    await assert.rejects(action(a), { status: 403 });
  assert.equal(calls.length, 0);
  assert.equal((await action({})).state, "matched");
  await j.lease.stop(id);
});
test("spoken checks are scoped, sanitized and discarded when permission is withdrawn", async (t) => {
  const { journal: j, settings, start, calls } = await example(t);
  await settings();
  const id = await start();
  const s = await j.snapshot();
  let checks = 0;
  const hooks = {
    get: () => s,
    refresh: async () => s,
    agentCheck: async (request) => {
      checks++;
      return j.call({ type: "agentCheck", id, request });
    },
  };
  const ask = (args) => voiceTool("check_agent", args, hooks, true, id);
  for (const a of [{}, { project: "Studio", port: 1 }, { project: "Stud" }]) assert((await ask(a)).error);
  assert.equal(checks, 0);
  const spoken = await ask({ project: "studio" });
  assert.equal(spoken.maxMinutes, 15);
  assert(!JSON.stringify(spoken).includes(project));
  assert.doesNotMatch(
    JSON.stringify(spoken),
    /test-credential|secret_session|private_profile|unpublished|5389/,
  );
  hooks.agentCheck = async () => {
    s.settings.shareAgentChecks = false;
    return { state: "matched", maxMinutes: 1, at: 1 };
  };
  await assert.rejects(ask({ project: "Studio" }));
  assert.equal(calls.length, 2);
  await j.lease.stop(id);
});
