import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID as uuid } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, rm, writeFile, readFile, stat, symlink, link, chmod, rename } from "node:fs/promises";
import samples from "../quality/assistant-codex-sample.cjs";
import { moduleAt } from "./modules.mjs";
const { CodexRegistry } = await moduleAt("src/assistant/codex-registry.ts");
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { providerConfig } = await moduleAt("src/assistant/providers.ts");
const { blank } = await moduleAt("src/assistant/contracts.ts");
const { matchSelection, batchRequest, fits } = await moduleAt("src/assistant/codex-selection.ts");
const { confirmLocalThreads } = await moduleAt("src/assistant/codex.ts");
async function setup(t) {
  const home = await mkdtemp(join(tmpdir(), "links-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const project = uuid(),
    workspace = uuid(),
    file = join(home, "assistant-codex-links.json");
  const sample = await samples.sample(home, project);
  const entry = { ...sample.link, name: "Studio" };
  const data = { version: 1, workspace, links: [sample.link] };
  const projects = [{ key: project, name: entry.name, parked: false }];
  const source = async () => ({ projects });
  const reg = await CodexRegistry.load(home, workspace, true);
  const review = (links = [entry]) => reg.review([], home, source, 3, links);
  const save = (ticket, revision = 3, done = () => {}) =>
    reg.update([], home, source, revision, { type: "save", ticket }, done);
  return { ...sample, project, workspace, home, file, entry, data, projects, source, reg, review, save };
}
test("finds unique exact project names and drops unrelated fields, remote hosts, archived projects and repeated IDs", async (t) => {
  const { entry, projects } = await setup(t);
  const row = {
    hostId: "local",
    threadId: entry.thread,
    threadTitle: entry.title,
    cwd: entry.cwd,
    projectName: entry.name,
    key: "ignored",
    profile: "ignored",
  };
  const match = (...targets) => matchSelection({ version: 1, targets }, projects);
  assert.deepEqual(match(row), { entries: [entry], skipped: 0 });
  assert.equal(match(row, { ...row, hostId: "elsewhere" }).skipped, 2);
  for (const change of [
    { hostId: "other" },
    { projectName: "STUDIO" },
    { cwd: "../private" },
    { cwd: "/a/../b" },
    { threadTitle: " " + entry.title },
    { threadTitle: "<analysis>" },
    { threadId: "broken" },
    { projectName: "Unknown" },
  ])
    assert.equal(match({ ...row, ...change }).skipped, 1);
  projects[0].parked = true;
  assert.equal(match(row).skipped, 1);
  projects[0].parked = false;
  projects.push({ key: uuid(), name: "STUDIO" });
  assert.equal(match(row).skipped, 1);
  assert.throws(() => match(...Array(501).fill(row)));
  assert.throws(() => matchSelection({ version: 2, targets: [row] }, projects));
});
test("rejects extra fields, duplicate threads, oversized groups and too many links", async (t) => {
  const { entry } = await setup(t);
  const request = { type: "verify", revision: 0, links: [entry] };
  assert(batchRequest.safeParse(request).success);
  assert(!batchRequest.safeParse({ ...request, links: [{ ...entry, agent: "other" }] }).success);
  assert(!batchRequest.safeParse({ type: "save", ticket: uuid(), links: [entry] }).success);
  assert(!fits([entry, entry]));
  const rows = Array.from({ length: 13 }, () => ({ ...entry, thread: uuid() }));
  assert(!fits(rows));
  assert(fits(rows.slice(1)));
  assert(!fits(Array.from({ length: 65 }, () => ({ ...entry, thread: uuid(), project: uuid() }))));
});
test("setup reads the index only, requires matching folder, title and session ID, and skips existing links", async (t) => {
  const { home, entry, log, dbfile, reg, source, review } = await setup(t);
  await rename(log, log + ".unreadable");
  assert.deepEqual([...(await confirmLocalThreads(home, [entry]))], [entry.thread]);
  for (const patch of [{ cwd: "/different" }, { title: "other" }, { thread: uuid() }])
    assert.equal((await review([{ ...entry, ...patch }])).ticket, undefined);
  assert.equal((await reg.review([entry], home, source, 3, [entry])).already, 1);
  const db = new DatabaseSync(dbfile);
  try {
    db.prepare("UPDATE threads SET rollout_path=?").run(log.replace(entry.thread, uuid()));
  } finally {
    db.close();
  }
  assert.deepEqual((await review()).matched, []);
});
test("a ticket cannot survive changed projects, desktop archiving, a newer review, revision drift, or a call", async (t) => {
  const { projects, review, save, dbfile, file } = await setup(t);
  const one = await review(),
    two = await review();
  await assert.rejects(save(one.ticket));
  await assert.rejects(save(two.ticket, 4));
  await assert.rejects(
    save(two.ticket, 3, () => {
      throw Error("busy");
    }),
    /busy/,
  );
  projects[0].parked = true;
  await assert.rejects(save(two.ticket));
  projects[0].parked = false;
  projects[0].key = uuid();
  await assert.rejects(save(two.ticket));
  await assert.rejects(stat(file), { code: "ENOENT" });
  const next = await setup(t);
  const verified = await next.review();
  const db = new DatabaseSync(next.dbfile);
  try {
    db.exec("UPDATE threads SET archived=1");
  } finally {
    db.close();
  }
  await assert.rejects(next.save(verified.ticket));
  await assert.rejects(stat(next.file), { code: "ENOENT" });
});
test("the five minute review expires and refuses externally edited files", async (t) => {
  const { review, save, file } = await setup(t);
  const { ticket } = await review();
  const before = Date.now();
  t.mock.method(Date, "now", () => before + 300001);
  await assert.rejects(save(ticket));
  const second = await review();
  await writeFile(file, "{}", { mode: 0o600 });
  await assert.rejects(save(second.ticket));
  assert.equal(await readFile(file, "utf8"), "{}");
});
test("private files reject symlinks, hardlinks, invalid contents, public permissions and a foreign workspace", async (t) => {
  const { home, file, data, workspace } = await setup(t);
  const conflict = async () => {
    const reg = await CodexRegistry.load(home, workspace, true);
    assert.equal(reg.enabled, false);
    assert.equal(reg.info([]).mode, "conflict");
    assert.deepEqual(reg.all([]), []);
  };
  await writeFile(file, "not json", { mode: 0o600 });
  await conflict();
  await writeFile(file, JSON.stringify({ ...data, workspace: uuid() }));
  await conflict();
  await writeFile(file, JSON.stringify(data));
  await chmod(file, 0o644);
  await conflict();
  await chmod(file, 0o600);
  const other = file + ".test";
  await rename(file, other);
  await symlink(other, file);
  await conflict();
  await rm(file);
  await link(other, file);
  await conflict();
});
test("explicit removal preserves manual links and can't replay a previous ticket", async (t) => {
  const { save, review, reg, home, workspace, file, source, project, link: primary } = await setup(t);
  const manual = (await samples.sample(home, project, "Manual")).link;
  const { ticket } = await review();
  await save(ticket);
  assert.deepEqual(reg.all([manual]), [manual, primary]);
  assert.equal(reg.info([primary]).mode, "conflict");
  assert.deepEqual(reg.all([primary]), [primary]);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  await assert.rejects(save(ticket));
  const loaded = await CodexRegistry.load(home, workspace, false);
  assert.equal(loaded.info([manual]).mode, "closed");
  assert.deepEqual(loaded.all([manual]), [manual, primary]);
  await assert.rejects(loaded.review([], home, source, 4, [primary]));
  const remove = { type: "remove", ticket: reg.info([manual]).remove };
  const erase = () => reg.update([manual], home, source, 4, remove, () => {});
  await erase();
  await assert.rejects(erase());
  assert.deepEqual(reg.all([manual]), [manual]);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")).links, []);
});
test("host setup adds no dispatch targets, reads only after consent and suspends paused projects", async (t) => {
  const { reg, workspace, project, home, entry, source, projects } = await setup(t);
  const cfg = providerConfig(workspace, false, { ATLAS_ASSISTANT_WORKSPACE: workspace });
  const journal = new Journal(home, source, cfg, () => assert.fail("Unexpected service"), home);
  const request = { type: "verify", revision: 0, links: [entry] };
  await assert.rejects(journal.setupCodex(request));
  journal.attachCodex(reg);
  const { ticket } = await journal.setupCodex(request);
  const result = await journal.setupCodex({ type: "save", ticket });
  assert.equal(result.count, 1);
  assert.equal(cfg.destinations.size, 0);
  assert.deepEqual(cfg.codex, []);
  await journal.refreshCodex();
  assert.equal(journal.codex.cache.size, 0);
  await assert.rejects(journal.updates({ project }));
  const b = await journal.read();
  await journal.change({
    id: uuid(),
    revision: b.revision,
    command: { type: "settings", value: { ...blank().settings, readCodex: true } },
  });
  await assert.rejects(
    journal.setupCodex({ type: "remove", ticket: result.remove, revision: b.revision + 1 }),
  );
  await journal.refreshCodex();
  assert.equal(journal.codex.cache.size, 1);
  assert.equal((await journal.updates({ project }))[0].output, "Navigation is ready for review.");
  await assert.rejects(journal.updates({ project }, true));
  projects[0].parked = true;
  await assert.rejects(journal.updates({ project }));
});

test("one independently approved route can overlap a closed read registry without granting other chats", async t=>{
  const {home,workspace,project,link,review,save}=await setup(t);
  const second=(await samples.sample(home,project,"Another")).link;
  const {ticket}=await review([{...link,name:"Studio"},{...second,name:"Studio"}]);
  await save(ticket);
  const loaded=await CodexRegistry.load(home,workspace,false);
  const cfg=providerConfig(workspace,false,{
    ATLAS_ASSISTANT_WORKSPACE:workspace,
    ATLAS_ASSISTANT_CODEX:JSON.stringify([link]),
    ATLAS_ASSISTANT_CODEX_QUEUE:JSON.stringify([link.thread])
  },true);
  const combined=loaded.readFeed(cfg.codex);
  assert.equal(combined.info.mode,"closed");
  assert.deepEqual(combined.links,[link,second]);
  assert.deepEqual([...cfg.destinations.keys()],[link.thread]);
  for(const delta of [{project:uuid()},{title:"Retitled"},{cwd:home+"/elsewhere"}]){
    const changed=[{...link,...delta}];
    assert.equal(loaded.readFeed(changed).info.mode,"conflict");
    assert.deepEqual(loaded.readFeed(changed).links,changed);
  }
  assert.equal((await CodexRegistry.load(home,workspace,true)).readFeed([link]).info.mode,"conflict");
  assert.equal((await CodexRegistry.load(home,uuid(),false)).readFeed([link]).info.mode,"conflict");
});
