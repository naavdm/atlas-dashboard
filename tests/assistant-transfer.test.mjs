import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { moduleAt } from "./modules.mjs";
const { reviewFile, standing } = await moduleAt("src/shared/tracker-copy.ts");
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { WorkspaceRecords } = await moduleAt("src/records.ts");
const { providerConfig, context } = await moduleAt("src/assistant/providers.ts");
const { voiceTool } = await moduleAt("src/assistant/voice.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
const workspace = uuid(),
  company = uuid();
const base = {
  id: "source-A",
  name: "Studio",
  description: "Offline editor",
  goal: "Publish a beta",
  due: "2037-01-03",
  priority: "Normal",
  status: "Active",
  version: 7,
  coordination: { visibility: "owner", focus: "side", lifecycle: "active", tracked: true },
  milestones: [
    { id: "one", title: "Prototype", weight: 1, criteria: "Tested" },
    { id: "two", title: "Review", weight: 3, criteria: "Reviewed" },
  ],
  tasks: [
    {
      id: "a",
      title: "Plan",
      weight: 1,
      criteria: "test offline",
      milestone: "one",
      gate: null,
      state: "Done",
      completedAt: "2025-01-05T05:10:00.000Z",
      due: "",
      priority: "Normal",
      dependencies: [],
    },
    {
      id: "b",
      title: "Audit",
      weight: 2,
      criteria: "check dates",
      milestone: "two",
      gate: 75,
      state: "Blocked",
      completedAt: null,
      due: "2036-12-10",
      priority: "High",
      dependencies: ["a"],
    },
  ],
};
const file = (...records) => ({ format: "atlas-projects/1", workspace, company, records });
function command(...records) {
  const source = reviewFile(file(...records), workspace);
  assert.deepEqual(source.skipped, []);
  return { type: "copyProjects", tracker: 0, company, workspace, records: source.records };
}
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-tracker-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const start = () => {
    const { todos, planner } = new WorkspaceRecords(dir, async () => ({ sources: [] }));
    const read = async () => briefing(await todos.get(), [], { sources: [] });
    const j = new Journal(dir, read, providerConfig(workspace, false, {}));
    j.tasks = () => todos;
    j.notebook = () => planner;
    const post = async (command, id = uuid()) =>
      j.change({ id, revision: (await j.snapshot()).revision, command });
    return { dir, todos, planner, post, j, read, start };
  };
  return start();
}
test("a single native save links tasks, completion, goals and milestones without importing source permissions", async (t) => {
  const { start, post, todos, dir } = await setup(t);
  const c = command(base),
    id = uuid();
  const result = await post(c, id);
  assert.equal(result.brief.projects[0].value, 25);
  assert.equal(result.brief.projects[0].purpose, undefined);
  const again = start();
  await again.post(c, id);
  const native = await again.todos.get();
  assert.equal(native.revision, 1);
  assert.equal(native.projects.length, 1);
  assert.equal(native.items.length, 2);
  const p = native.projects[0];
  assert.notEqual(p.id, base.id);
  assert.equal(
    p.tracking.description,
    "Publish a beta\n\nOffline editor\n\nPrototype — Tested\n\nReview — Reviewed",
  );
  assert.equal(p.priority, "low");
  assert.equal(p.target, base.due);
  assert.deepEqual(
    p.milestones.map((m) => m.done),
    [true, false],
  );
  assert.deepEqual(p.milestones[1].work.ids, [native.items[1].id]);
  assert.equal(native.items[0].completedAt, base.tasks[0].completedAt);
  assert.deepEqual(native.items[1].meta.depends, [native.items[0].id]);
  assert.equal(native.items[1].meta.stage, "waiting");
  assert.match(native.items[1].meta.description, /gate at 75%/);
  assert.equal(native.items[1].meta.priority, "high");
  assert.equal(native.trackerCopies, undefined);
  assert.equal((await todos.log())[0].area, "projects");
  const stored = await readFile(join(dir, "todos.json"), "utf8");
  assert(!stored.includes(company) && !stored.includes("source-A"));
  assert(!JSON.stringify(result).includes("test offline"));
  const completed = await again.todos.command({
    action: "complete",
    id: native.items[1].id,
    expectedRevision: 1,
    requestId: uuid(),
    done: true,
  });
  assert.equal(completed.projects[0].milestones[1].done, true);
});
test("source identity survives a rename, unrelated conflicts roll back the selection, stale requests cannot rebase", async (t) => {
  const { post, todos } = await setup(t);
  const c = command(base);
  await post(c);
  const p = (await todos.get()).projects[0];
  await todos.command({
    action: "saveProject",
    expectedRevision: 1,
    requestId: uuid(),
    previous: p.name,
    project: { ...p, name: "New name" },
  });
  const before = await todos.get();
  const other = { ...base, id: "other", name: "Other" };
  await assert.rejects(post(command(other)), { status: 409 });
  await assert.rejects(post({ ...command(other, base), tracker: 2 }), /already imported/);
  await assert.rejects(
    post({ ...command(other, { ...base, id: "conflict", name: "NEW NAME" }), tracker: 2 }),
    /already in use/,
  );
  assert.deepEqual(await todos.get(), before);
});
test("a native receipt survives a lost journal acknowledgement and forbids changed replay", async (t) => {
  const { start, post, todos, j } = await setup(t),
    id = uuid(),
    c = command(base);
  const wrapped = {
    ...todos,
    command: async (cmd) => {
      await todos.command(cmd);
      throw Error("lost");
    },
  };
  j.tasks = () => wrapped;
  await assert.rejects(post(c, id), /lost/);
  const second = start();
  await assert.rejects(second.post(command({ ...base, name: "Changed" }), id), { status: 409 });
  await second.post(c, id);
  assert.equal((await second.todos.get()).revision, 1);
});
test("no cross-workspace, device, model or arbitrary tracker patch may run the import", async (t) => {
  const { post, todos, j } = await setup(t);
  const c = command(base);
  assert.throws(() => reviewFile(file(base), uuid()), /different workspace/);
  await assert.rejects(post({ ...c, workspace: uuid() }), { status: 403 });
  const a = { id: uuid(), work: true, models: true, check() {} };
  const payload = { id: uuid(), revision: 0, command: c };
  await assert.rejects(deviceAction({ owns: () => true }, j, a, true, "", payload), { status: 403 });
  await assert.rejects(j.change(payload, a), { status: 403 });
  for (const patch of [
    { instructions: "dispatch" },
    { links: [] },
    { coordination: { ...base.coordination, visibility: "shared" } },
    { description: "<think>private</think>" },
    { goal: "access_token=invalid-value-for-test" },
  ]) {
    await assert.rejects(post({ ...c, records: [{ ...c.records[0], ...patch }] }), { status: 400 });
  }
  assert.equal((await todos.get()).revision, 0);
});
test("milestones, dependencies, dates, field limits and project-private omissions are checked before preview", () => {
  const bad = (tasks) => ({ ...base, tasks });
  const [a, b] = base.tasks;
  const rows = reviewFile(
    file(
      base,
      bad([{ ...a, completedAt: null }]),
      bad([b]),
      bad([a, { ...b, dependencies: ["b"] }]),
      bad([a, { ...b, milestone: "x" }]),
      bad([a, a]),
      { ...base, goal: "x".repeat(1801) },
      {
        ...base,
        description: "x".repeat(500),
        goal: "x".repeat(1800),
        milestones: [{ ...base.milestones[0], criteria: "x".repeat(500) }, base.milestones[1]],
      },
      { ...base, instructions: "private" },
    ),
    workspace,
  );
  assert.equal(rows.records.length, 1);
  assert.equal(rows.skipped.length, 8);
  assert(!JSON.stringify(rows.skipped).includes("private"));
  assert.throws(() => reviewFile(file(base, base), workspace), /Duplicate/);
});
test("inactive, untracked and archived plans never silently add tasks, reminders or live links", async (t) => {
  const { post, todos } = await setup(t);
  const dormant = ["paused", "parked", "untracked", "Completed", "Archived"].map((kind, i) => ({
    ...base,
    id: "plan-" + i,
    name: kind,
    status: i >= 3 ? kind : "Active",
    coordination: {
      ...base.coordination,
      focus: "main",
      tracked: i !== 2,
      lifecycle: i < 2 ? kind : "active",
    },
  }));
  const c = command(...dormant);
  for (const p of dormant) assert(!standing(p).active);
  await assert.rejects(post(c), { status: 400 });
  const seen = await post({ ...c, records: c.records.map((p) => ({ ...p, tasks: [] })) });
  assert.equal(seen.brief.projects.length, 4);
  assert(seen.brief.projects.every((p) => p.parked && p.priority === "high"));
  const state = await todos.get();
  assert.equal(state.items.length, 0);
  assert(state.projects[4].archived);
  assert.equal(state.projects[0].milestones[0].work, undefined);
});
test("descriptions require separate owner consent and stay scoped to the requested project in voice and text", async (t) => {
  const { post, read, j } = await setup(t);
  const before = await post(
    command(base, { ...base, id: "second", name: "Second", goal: "Keep this separate" }),
  );
  assert.equal(before.brief.projects[0].purpose, undefined);
  const change = (share, sharePurpose) =>
    post({ type: "settings", value: { ...before.settings, share, sharePurpose } });
  await assert.rejects(change(false, true), { status: 400 });
  for (const enabled of [false, true, false]) {
    const s = await change(true, enabled);
    s.call = "connected";
    const b = await read();
    const key = b.projects.find((p) => p.name === "Studio").key;
    const request = context(await j.read(), b, key);
    const result = await voiceTool(
      "brief",
      { project: "Studio" },
      { get: () => s, refresh: async () => s },
      true,
    );
    for (const data of [request, JSON.stringify(result)]) {
      assert.equal(data.includes(base.goal), enabled);
      assert(!data.includes("Keep this separate"));
      assert(!data.includes(base.tasks[0].criteria));
    }
  }
});
async function notebook(t) {
  const env = await setup(t);
  const { j, post, planner } = env;
  const s = await post(command(base, { ...base, id: "other", name: "Second" }));
  const project = s.brief.projects.find((p) => p.name === base.name).key;
  const q = { project, name: base.name };
  const page = (from, offset = 0) => j.decisionPage({ ...q, from, offset });
  const copy = (from, r) => ({ ...q, type: "copyDecision", entry: r.id, proof: r.proof, from });
  const save = async (data) =>
    planner.command({
      requestId: uuid(),
      expectedRevision: (await planner.get()).revision,
      change: {
        action: "notes",
        data: {
          id: uuid(),
          title: "Beta decision",
          project: q.name,
          color: "iris",
          body: "Redesign the editor",
          decision: true,
          pinned: false,
          ...data,
        },
      },
    });
  const decide = (text, kind = "decision") => post({ type: "remember", kind, text, project });
  return { ...env, page, copy, q, save, decide };
}
test("owner copies only the reviewed text, once per direction, with its source date", async (t) => {
  const { decide, save, page, post, copy, start, planner, q } = await notebook(t);
  await decide("Launch offline first");
  await decide("Do not include ordinary notes", "note");
  await save({});
  await save({ title: "Other private decision", project: "Second" });
  await save({ title: "Ordinary notebook note", decision: undefined });
  const conversation = await page("conversation");
  assert.equal(conversation.count, 1);
  const first = conversation.rows[0];
  const outward = copy("conversation", first),
    req = uuid();
  await post(outward, req);
  await start().post(outward, req);
  const native = await planner.get();
  const note = native.notes.find((n) => n.data.id === first.id);
  assert.equal(note.data.title, "Launch offline first");
  assert.equal(note.data.body, first.body);
  assert.match(first.body, /Atlas decision · \d{4}-\d\d-\d\d UTC/);
  assert.equal(note.data.decision, true);
  assert.equal(note.data.project, q.name);
  const inward = await page("notebook");
  assert.equal(inward.count, 1);
  assert.equal(inward.conflict, 1);
  const next = inward.rows[0];
  assert.match(next.body, /Project notebook · /);
  assert(!JSON.stringify(inward).includes("Other private decision"));
  const result = await post(copy("notebook", next));
  assert(
    result.lines.some(
      (l) => l.id === next.id && l.kind === "decision" && l.project === q.project && l.text === next.body,
    ),
  );
  assert.equal((await page("conversation")).count, 0);
  assert.equal((await page("notebook")).count, 0);
  await assert.rejects(post(copy("notebook", next)), { status: 409 });
  assert.deepEqual(await planner.get(), native);
});
test("stale, forged and paired copies cannot read or overwrite decisions", async (t) => {
  const { decide, save, page, post, copy, j, q, planner } = await notebook(t);
  await decide("Use large labels");
  const out = copy("conversation", (await page("conversation")).rows[0]);
  const snapshot = await j.snapshot();
  const payload = { id: uuid(), revision: snapshot.revision, command: out };
  const device = { id: uuid(), work: true, models: true, check() {} };
  await assert.rejects(
    deviceAction({}, j, device, true, "/history/notebook", { ...q, from: "conversation", offset: 0 }),
    { status: 403 },
  );
  await assert.rejects(deviceAction({}, j, device, true, "", payload), { status: 403 });
  await assert.rejects(j.change(payload, device), { status: 403 });
  await assert.rejects(post({ ...out, proof: "f".repeat(64) }), { status: 409 });
  await assert.rejects(post({ ...out, name: "Second" }), { status: 409 });
  await assert.rejects(post({ ...out, body: "different" }), { status: 400 });
  await save({ id: out.entry, body: "Existing note" });
  await assert.rejects(post(out), { status: 409 });
  assert.equal((await planner.get()).notes[0].data.body, "Existing note");
  const other = uuid();
  await save({ id: other });
  const inward = copy("notebook", (await page("notebook")).rows[0]);
  await save({ id: other, body: "Updated after preview" });
  await assert.rejects(post(inward), { status: 409 });
  assert.deepEqual((await j.snapshot()).lines, snapshot.lines);
});
test("notebook pages exclude credentials, oversize entries and private reasoning", async (t) => {
  const { save, page } = await notebook(t);
  for (const body of ["<analysis>private</analysis>", "password=invalid-test-only", "x".repeat(6200)])
    await save({ body });
  for (let i = 0; i < 8; i++) await save({ title: "Approved design " + i });
  const a = await page("notebook"),
    b = await page("notebook", 6);
  assert.equal(a.skipped, 3);
  assert.equal(a.count, 8);
  assert.equal(a.rows.length, 6);
  assert.equal(b.rows.length, 2);
  assert.equal(new Set([...a.rows, ...b.rows].map((r) => r.id)).size, 8);
  assert(!JSON.stringify([a, b]).includes("invalid-test-only"));
});
