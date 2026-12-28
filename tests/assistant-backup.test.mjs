import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { mkdtemp, rm, writeFile, readFile, readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { moduleAt } from "./modules.mjs";
const { providerConfig } = await moduleAt("src/assistant/providers.ts");
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { blank } = await moduleAt("src/assistant/contracts.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { protectHistory, readHistoryFile, counts, subset, eligible, historyFile } = await moduleAt(
  "src/assistant/history-file.ts",
);
const { destinations, restoreHistory, readyToCopy } = await moduleAt("src/assistant/history-storage.ts");
const { protectBackup, workspaceHeader } = await moduleAt("src/shared/backup-envelope.ts");
const project = uuid(),
  other = uuid();
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAgMBApWl31UAAAAASUVORK5CYII=";
const password = "temporary fixture only";
const tracker = () => ({
  revision: 2,
  items: [],
  projects: [
    [project, "Studio"],
    [other, "Other"],
  ].map(([id, name]) => ({
    id,
    name,
    cover: null,
    repository: "",
    release: "",
    milestones: [{ title: "Ship beta", done: false }],
    links: [],
    target: null,
    color: "ocean",
  })),
});
async function local(t, todos = tracker()) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-vault-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const workspace = uuid();
  function start() {
    const j = new Journal(
      dir,
      async () => briefing(todos, [], { sources: [] }),
      providerConfig(workspace, false, {}),
      () => assert.fail("no providers"),
    );
    const store = { get: async () => todos };
    j.tasks = () => store;
    const post = async (command) =>
      j.change({ id: uuid(), revision: (await j.snapshot()).revision, command });
    const exportData = async (scope = null) =>
      j.historyOperation("export", { revision: (await j.snapshot()).revision, project: scope });
    const input = (history, revision = 0) => ({
      id: uuid(),
      revision,
      workspace,
      history,
      confirm: "restore",
    });
    return { j, dir, start, post, exportData, input, workspace };
  }
  return start();
}
async function sample(t) {
  const s = await local(t);
  const { post } = s;
  await post({
    type: "settings",
    value: { ...blank().settings, profile: "PRIVATE PROFILE", dailyText: 17, share: true },
  });
  await post({ type: "remember", kind: "note", project: "", text: "Personal reminder" });
  await post({ type: "remember", kind: "note", project: other, text: "Different project" });
  await post({ type: "visual", kind: "image", title: "Layout", content: png, project });
  const view = await post({ type: "visual", kind: "plan", title: "Roadmap", content: "", project });
  const [a, b] = view.visuals;
  const frame = {
    asset: a.id,
    compare: b.id,
    x: 38,
    y: 87,
    zoom: 2,
    marks: [{ label: "Action", x: 44, y: 53 }],
  };
  await post({ type: "remember", kind: "decision", text: "Offline first", project, frame });
  const source = await s.j.read();
  const call = uuid(),
    at = Date.now() - 4000;
  source.lines.at(-1).originCall = call;
  source.lines.unshift(
    { project, at, call, kind: "user", text: "Use short labels", id: uuid() },
    { project, at: at + 250, call, kind: "atlas", text: "One label per control", id: uuid() },
  );
  await writeFile(join(s.dir, "assistant.json"), JSON.stringify(source));
  return s;
}
test("encrypted history round-trip, a new workspace, exact call recall, visual references and no operational state", async (t) => {
  const s = await sample(t);
  const data = await s.exportData();
  assert.deepEqual(counts(data), { entries: 7, decisions: 1, calls: 1, visuals: 2, images: 1 });
  assert.deepEqual(Object.keys(data).sort(), ["format", "images", "lines", "saved", "topics", "visuals"]);
  assert(!JSON.stringify(data).includes("PRIVATE PROFILE"));
  const file = await protectHistory(data, password);
  const bytes = Buffer.from(await file.arrayBuffer());
  assert.equal(bytes.subarray(0, 8).toString(), "ATLSAI1\n");
  for (const v of ["Offline first", "Personal reminder", "Action", png, password, project])
    assert(!bytes.includes(v));
  const value = await readHistoryFile(file, password);
  assert.deepEqual(value, data);
  const target = await local(t);
  const request = target.input(value);
  assert.equal((await target.j.historyOperation("restore", request)).replay, false);
  const again = target.start().j;
  assert.equal((await again.historyOperation("restore", request)).replay, true);
  const b = await again.read();
  assert.deepEqual(b.settings, blank().settings);
  assert.equal(b.jobs.length, 0);
  assert.equal(b.revision, 1);
  assert.equal(b.lines.length, data.lines.length);
  assert.equal(b.receipts.length, 1);
  const v = b.lines.find((l) => l.kind === "decision").frame;
  assert.notEqual(v.asset, data.images[0].id);
  assert.equal(v.compare, b.visuals.find((x) => x.kind === "plan").id);
  assert.equal(v.zoom, 2);
  assert.equal(v.marks[0].label, "Action");
  assert.equal((await again.image(v.asset)).data, png);
  if (process.platform !== "win32")
    assert.equal((await stat(join(target.dir, "assistant-" + v.asset + ".png.json"))).mode & 0o777, 0o600);
  const calls = await again.sessions({ project });
  assert.equal(calls.items[0].words[0].text, "Use short labels");
  assert.equal(calls.items[0].decision, "Offline first");
  assert.equal(calls.items[0].visual.frame.asset, v.asset);
  await assert.rejects(again.historyOperation("restore", { ...request, id: uuid(), revision: 1 }), {
    status: 409,
  });
  await assert.rejects(
    again.historyOperation("restore", { ...request, history: { ...value, saved: value.saved + 1 } }),
    { status: 409 },
  );
});
test("password, altered bytes, wrong file type and invalid history fail before any restore", async (t) => {
  const d = await (await sample(t)).exportData();
  await assert.rejects(protectHistory(d, "short"), /password/);
  const file = await protectHistory(d, password);
  await assert.rejects(readHistoryFile(file, "different password"), /password/);
  const bytes = new Uint8Array(await file.arrayBuffer());
  bytes[40] ^= 1;
  await assert.rejects(readHistoryFile(new Blob([bytes]), password), /damaged/);
  const ws = await protectBackup(new TextEncoder().encode(JSON.stringify(d)), workspaceHeader, password);
  await assert.rejects(readHistoryFile(ws, password), /workspace/);
  await assert.rejects(protectHistory({ ...d, settings: {} }, password), /verified/);
});
test("source scopes include their whole visual closure and exclude other topics", async (t) => {
  const source = await sample(t);
  const h = await source.exportData(project);
  const personal = await source.exportData("");
  assert.equal(personal.lines.length, 1);
  assert.equal(personal.images.length, 0);
  assert.equal(h.topics.length, 1);
  assert.equal(h.images.length, 1);
  assert(!JSON.stringify(h).includes("Personal reminder"));
  const destination = await local(t);
  const c1 = destination.input(personal);
  await destination.j.historyOperation("restore", c1);
  const full = await source.exportData();
  const targets = await destination.j.historyOperation("targets");
  assert.equal(
    eligible(
      full.topics.find((t) => !t.project),
      targets.targets,
    ),
    "Already has history",
  );
  await assert.rejects(destination.j.historyOperation("restore", destination.input(full, 1)), {
    status: 409,
  });
  const one = subset(full, new Set([project]));
  await destination.j.historyOperation("restore", destination.input(one, 1));
  const all = await destination.exportData();
  assert.equal(all.topics.length, 2);
  assert(!JSON.stringify(all).includes("Different project"));
  assert.equal(all.lines.filter((l) => l.text === "Personal reminder").length, 1);
});
test("wrong workspace, replaced projects, renamed projects, changed review and disclosure consent stop the batch", async (t) => {
  const d = await (await sample(t)).exportData(project);
  const tasks = tracker(),
    track = tasks.projects[0],
    target = await local(t, tasks);
  const save = (arg) => target.j.historyOperation("restore", arg);
  const req = target.input(d);
  await assert.rejects(save({ ...req, workspace: uuid() }), { status: 409 });
  track.id = uuid();
  await assert.rejects(save(req), { status: 409 });
  track.id = project;
  for (const snapshot of [
    { project, name: null },
    { project: "name:Studio", name: "Studio" },
    { project: "", name: "Studio" },
  ]) {
    assert.match(eligible(snapshot, [{ ...snapshot, used: false }]), /Missing project/);
  }
  track.name = "Renamed";
  await assert.rejects(save(req), { status: 409 });
  track.name = "Studio";
  await target.post({ type: "settings", value: { ...blank().settings, share: true } });
  await assert.rejects(save(req), { status: 409 });
  await assert.rejects(save({ ...req, revision: 1 }), /sharing/);
  assert.equal((await target.j.read()).lines.length, 0);
  const b = blank();
  b.jobs = [{ status: "uncertain" }];
  assert.throws(() => readyToCopy(destinations(b, tasks, ""), 0, true), /work/);
  assert.throws(() => readyToCopy(destinations(blank(), tasks, "unconfirmed"), 0, false), /call/);
});
test("forged assets, broken comparisons, invalid dates, live jobs, private content and mismatched calls fail closed", async (t) => {
  const file = await (await sample(t)).exportData();
  const target = await local(t);
  for (const edit of [
    (h) => (h.images = []),
    (h) => h.visuals.push(h.visuals[0]),
    (h) => (h.visuals[1].project = other),
    (h) => (h.lines.at(-1).frame.asset = uuid()),
    (h) => (h.lines[0].at = 1e16),
    (h) => (h.jobs = []),
    (h) => (h.lines[0].text = "password=not-for-testing"),
    (h) => (h.lines[1].text = "<analysis>hidden</analysis>"),
    (h) => (h.lines.at(-1).call = uuid()),
    (h) => (h.images[0].data = "data:image/png;base64,AAAA"),
    (h) => h.lines.push(h.lines[0]),
  ]) {
    const h = structuredClone(file);
    edit(h);
    await assert.rejects(target.j.historyOperation("restore", target.input(h)), { status: 400 });
  }
  assert.deepEqual(await readdir(target.dir), []);
  const original = await sample(t);
  const image = (await original.exportData()).images[0];
  await unlink(join(original.dir, "assistant-" + image.id + ".png.json"));
  await assert.rejects(original.exportData(), /missing/);
});
test("device route allowlists deny export, restore and destination discovery even for privileged devices", async (t) => {
  const { j } = await local(t);
  for (const path of ["targets", "export", "restore"])
    await assert.rejects(
      deviceAction(
        {},
        j,
        { work: true, models: true, id: uuid(), check() {} },
        path !== "targets",
        "/history/" + path,
        {},
      ),
      { status: 403 },
    );
});
test("failed journal writes roll back unpublished images and keep a committed image on a lost acknowledgement", async (t) => {
  const h = await (await sample(t)).exportData(project);
  for (const published of [false, true]) {
    const { dir, j, input } = await local(t);
    const persist = j.save.bind(j);
    j.save = async (b) => {
      if (published) await persist(b);
      throw Error("simulated failure");
    };
    const request = input(h);
    await assert.rejects(j.historyOperation("restore", request), { status: 503 });
    const files = await readdir(dir);
    assert.equal(
      files.some((f) => f.endsWith(".png.json")),
      published,
    );
    const saved = await j.read();
    if (published) assert.equal((await j.image(saved.visuals[0].id)).data, png);
    else assert.deepEqual(files, []);
  }
});
