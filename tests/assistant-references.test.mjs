import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID as uuid } from "node:crypto";
import { chmod, writeFile, symlink, link as hardlink, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { moduleAt } from "./modules.mjs";
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { providerConfig } = await moduleAt("src/assistant/providers.ts");
const { voiceTool } = await moduleAt("src/assistant/voice.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
const workspace = uuid(),
  project = uuid(),
  thread = uuid(),
  title = "Review flow",
  account = "chatgpt:owner-one";
const link = { type: "linkChat", project, thread, title };
const at = 1735690900;
const options = {
  ATLAS_ASSISTANT_WORKSPACE: workspace,
  ATLAS_ASSISTANT_CHATGPT: "catalog",
  ATLAS_ASSISTANT_CHAT_URL: "http://127.0.0.1:8080/v1/chat/completions",
  ATLAS_ASSISTANT_MODEL: "fixture",
};
async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), "atlas-web-check-"));
  const folder = join(home, ".local/share/chatgpt-desktop-account/sqlite");
  await mkdir(folder, { recursive: true });
  const file = join(folder, "codex.db"),
    db = new DatabaseSync(file);
  t.after(async () => {
    db.close();
    await rm(home, { recursive: true, force: true });
  });
  db.exec(
    "CREATE TABLE local_thread_catalog(host_id TEXT,project_id TEXT,thread_id TEXT,source_kind TEXT,display_title TEXT,source_updated_at REAL,missing_candidate INTEGER);",
  );
  const add = (id, name, host = account) =>
    db
      .prepare("INSERT INTO local_thread_catalog VALUES(?,?,?,'chatgpt',?,?,0)")
      .run(host, "g-p-design", id, name, at);
  add(thread, title);
  add(uuid(), "Other private chat");
  const set = (field, value) =>
    db.prepare("UPDATE local_thread_catalog SET " + field + "=? WHERE thread_id=?").run(value, thread);
  const item = { id: project, name: "Studio", release: "Beta", target: null, milestones: [] };
  let paused = false;
  const source = async () =>
    briefing(
      {
        items: [],
        projects: [
          paused ? { ...item, tracking: { status: "paused" } } : item,
          { ...item, id: other, name: "Kitchen" },
        ],
      },
      [],
      {
        sources: [],
      },
    );
  const sent = [];
  const make = (env = options) =>
    new Journal(
      home,
      source,
      providerConfig(workspace, false, env),
      async (url, o) => {
        sent.push(o.body);
        return Response.json({ choices: [{ message: { content: "Advisory" } }] });
      },
      home,
    );
  const j = make();
  const change = async (command, service = j) =>
    service.change({ id: uuid(), revision: (await service.snapshot()).revision, command });
  return {
    home,
    db,
    file,
    add,
    set,
    j,
    sent,
    change,
    make,
    pause: (v) => {
      paused = v;
    },
  };
}
const other = uuid(),
  missing = uuid();
const { referenceFile } = await moduleAt("src/assistant/references.ts");
const { catchUp, spokenCatchUp } = await moduleAt("src/assistant/catch-up.ts");
const observed = Date.now() - 4000;
const chats = [
  { thread, title, updated: at * 1000 },
  { thread: missing, title: "Private follow-up", updated: observed - 3000 },
];
const file = {
  format: "atlas-chat-references/1",
  observed,
  groups: [{ id: "g-p-design", label: "Concepts", chats }],
};
const save = { type: "saveReferences", source: "g-p-design", project, name: "Studio", observed, chats };
const track = { type: "trackReferences", project, name: "Studio", threads: [thread, missing] };
test("Strict timestamps, no extra data, duplicate IDs, unsafe labels, prompt bodies, or invalid paths", () => {
  assert(referenceFile.safeParse(file).success);
  const section = file.groups[0];
  for (const invalid of [
    { ...file, token: "never" },
    { ...file, observed: Date.now() + 60000 },
    { ...file, groups: [section, section] },
    { ...file, groups: [{ ...section, id: "../secrets" }] },
    ...[
      { thread: "bad" },
      { messages: ["private"] },
      { summary: "private" },
      { title: "<analysis>" },
      { title: "api_key=TESTTESTTEST" },
      { updated: observed + 1 },
    ].map((extra) => ({ ...file, groups: [{ ...section, chats: [{ ...chats[0], ...extra }] }] })),
  ]) {
    assert.equal(referenceFile.safeParse(invalid).success, false);
  }
});
test("Explicit selection, exact retry, no implied tracking, access or work, survives restart", async (t) => {
  const { home, make, j, sent } = await fixture(t);
  const req = { revision: 0, id: uuid(), command: save };
  const state = await j.change(req);
  assert.equal(state.references.length, 2);
  assert.equal(
    state.config.destinations.length + state.chatgpt.length + state.jobs.length + state.lines.length,
    0,
  );
  assert.equal((await j.change(req)).revision, state.revision);
  await assert.rejects(j.change({ ...req, command: { ...save, chats: [chats[0]] } }));
  const path = join(home, "assistant.json");
  const before = await readFile(path);
  await make().refreshChats();
  assert.deepEqual(await readFile(path), before);
  assert.deepEqual((await make().snapshot()).references, state.references);
  assert.equal(sent.length, 0);
  assert(!before.toString().includes(account));
});
test("Only explicit host check upgrades known records. Missing entries remain saved only. No account data is returned.", async (t) => {
  const { j, change, sent, set } = await fixture(t);
  await change(save);
  await assert.rejects(change(link));
  set("source_updated_at", at + 12);
  const state = await change(track);
  assert.deepEqual(
    state.references.map((r) => r.thread),
    [missing],
  );
  assert.equal(state.chatgpt[0].thread, thread);
  assert.equal(state.chatgpt[0].state, "changed");
  assert(!JSON.stringify(state).includes(account));
  await assert.rejects(change({ ...track, threads: [missing] }));
  await assert.rejects(change(save));
  set("host_id", "chatgpt:other");
  await j.refreshChats();
  assert.equal((await j.snapshot()).chatgpt[0].state, "unknown");
  assert.equal(sent.length, 0);
});
test("Missing or ambiguous matches and earlier local dates do not overwrite a reference", async (t) => {
  const { change, set, add, j, make } = await fixture(t);
  const first = await change(save);
  await assert.rejects(change(track, make({})));
  for (const [field, value, restore] of [
    ["project_id", "different", "g-p-design"],
    ["display_title", "New", title],
    ["missing_candidate", 1, 0],
    ["source_updated_at", at - 1, at],
  ]) {
    set(field, value);
    await assert.rejects(change(track));
    set(field, restore);
  }
  add(thread, title, "chatgpt:duplicate");
  await assert.rejects(change(track));
  assert.deepEqual((await j.snapshot()).references, first.references);
});
test("No silent remap, rollback, stale names, or changes from a paired device or paused tracker", async (t) => {
  const { j, change, pause } = await fixture(t);
  await change(save);
  const wait = [
    { ...save, project: other, name: "Kitchen", chats: [{ ...chats[0], thread: uuid() }] },
    { ...save, observed: observed + 2000, chats: [{ ...chats[0], updated: at * 1000 - 1 }] },
    { ...save, observed: observed + 2000, chats: [{ ...chats[0], title: "Swapped" }] },
    { ...save, name: "Wrong" },
    { ...track, threads: [missing, uuid()] },
    { ...track, name: "Wrong" },
  ];
  for (const c of wait) await assert.rejects(change(c));
  const full = { check() {}, work: true, models: true, id: uuid() };
  for (const command of [save, track, { type: "dropReference", thread }]) {
    const req = { command, revision: 1, id: uuid() };
    await assert.rejects(deviceAction({}, j, full, true, "", req), (e) => e.status === 403);
    await assert.rejects(j.change(req, full));
  }
  pause(true);
  await assert.rejects(change(track));
  await assert.rejects(change({ ...save, observed: observed + 1 }));
  assert.equal(catchUp(await j.snapshot(), project).active, 0);
  assert.equal((await j.snapshot()).revision, 1);
});
test("Voice references require distinct consent, have provenance, and never contain IDs or message bodies", async (t) => {
  const { j, change, sent, pause } = await fixture(t);
  const s = await change(save);
  const read = async (name, args) =>
    voiceTool(
      name,
      args,
      {
        get: () => ({ ...s, settings: { share: true } }),
        refresh: async () => ({ ...(await j.snapshot()), call: "connected" }),
        stage() {},
      },
      true,
    );
  const prefs = { ...s.settings, share: true, shareChatGPT: true, text: true };
  await change({ type: "settings", value: prefs });
  assert.equal((await read("brief", { project: "Studio" })).savedReferences, undefined);
  assert(!JSON.stringify(await read("catch_up", {})).includes("Private follow-up"));
  assert.match(JSON.stringify(catchUp(s, project)), /Imported ChatGPT timestamp/);
  await change({ type: "settings", value: { ...prefs, shareReferences: true } });
  const reply = await read("brief", { project: "Studio" });
  assert.equal(reply.savedReferences.count, 2);
  assert.equal((await read("brief", { project: "Kitchen" })).savedReferences, undefined);
  assert(!JSON.stringify(await read("brief", {})).includes(title));
  const digest = JSON.stringify(spokenCatchUp(await j.snapshot(), project));
  assert.match(digest, /Private follow-up/);
  assert.match(digest, /Imported ChatGPT timestamp/);
  for (const secret of [thread, missing, project, "g-p-design", account])
    assert(!(digest + JSON.stringify(reply)).includes(secret));
  await change({ type: "say", text: "Suggest a design", project });
  assert.equal(sent.length, 1);
  assert(!sent[0].includes("Private follow-up"));
  pause(true);
  assert.equal((await read("brief", { project: "Studio" })).savedReferences, undefined);
});
test("Newer observations update exact records. Dropping the last entry revokes sharing. Clear removes references.", async (t) => {
  const { change, j } = await fixture(t);
  const state = await change(save);
  await change({ type: "settings", value: { ...state.settings, share: true, shareReferences: true } });
  const fresh = { ...save, observed: observed + 10, chats: [{ ...chats[0], updated: observed }] };
  assert.equal((await change(fresh)).references.length, 2);
  await change({ type: "dropReference", thread });
  const empty = await change({ type: "dropReference", thread: missing });
  assert(!empty.references && !empty.settings.shareReferences);
  await change(fresh);
  await change({ type: "clear", confirm: "ERASE" });
  assert.equal((await j.snapshot()).references, undefined);
});

const automatic = {
  type: "watchReferences",
  accountFrom: thread,
  targets: [{ thread: missing, project, name: "Studio" }],
};
const cancel = { type: "stopMatching", threads: [missing] };
async function prepareWaiting(t) {
  const f = await fixture(t);
  await f.change(save);
  await f.change(track);
  return f;
}
test("An opt-in retry survives restart and notices the selected chat on the next local refresh, without a model", async (t) => {
  const { home, change, j, make, sent, db, add } = await prepareWaiting(t);
  const req = { id: uuid(), command: automatic, revision: (await j.snapshot()).revision };
  const waiting = await j.change(req);
  assert.equal((await j.change(req)).revision, waiting.revision);
  assert.equal(waiting.chatgpt.length, 1);
  assert(waiting.references[0].attempted);
  assert.equal(catchUp(waiting, project).waiting, 1);
  assert.throws(() => spokenCatchUp(waiting, project), /Context sharing is off/);
  assert.equal(
    spokenCatchUp({ ...waiting, settings: { ...waiting.settings, share: true } }, project)
      .awaitingDesktopMatch,
    0,
  );
  const owner = JSON.parse(await readFile(join(home, "assistant.json"), "utf8")).references[0].retry.owner;
  assert.match(owner, /^[0-9a-f]{64}$/);
  for (const withheld of [account, owner]) assert(!JSON.stringify(waiting).includes(withheld));
  assert(!(await readFile(join(home, "assistant.json"), "utf8")).includes(account));
  const sharing = await change({
    type: "settings",
    value: { ...waiting.settings, share: true, shareReferences: true },
  });
  assert.equal(spokenCatchUp(sharing, project).awaitingDesktopMatch, 1);
  add(missing, chats[1].title);
  db.prepare("UPDATE local_thread_catalog SET source_updated_at=? WHERE thread_id=?").run(
    (observed + 1000) / 1000,
    missing,
  );
  const restarted = make();
  await restarted.refreshChats();
  const s = await restarted.snapshot();
  assert(!s.references && !s.settings.shareReferences && !s.settings.shareChatGPT);
  assert.equal(s.chatgpt.length, 2);
  assert.equal(s.chatgpt.find((w) => w.thread === missing).state, "changed");
  assert.equal(s.usage.calls + s.usage.turns + s.jobs.length + s.lines.length + sent.length, 0);
  await restarted.refreshChats();
  assert.equal((await restarted.snapshot()).chatgpt.length, 2);
  await assert.rejects(
    change({ ...save, name: "Kitchen", project: other, chats: [{ ...chats[0], thread: uuid() }] }),
  );
});
test("A wrong account, ambiguous entry, stale date, renamed or relocated chat never gets promoted", async (t) => {
  const { change, set, j, add, db, make } = await prepareWaiting(t);
  set("host_id", "chatgpt:other");
  await assert.rejects(change(automatic));
  set("host_id", account);
  await change(automatic);
  await change({ type: "unlinkChat", thread });
  const title = chats[1].title;
  add(missing, title, "chatgpt:different");
  const update = (field, value) =>
    db.prepare("UPDATE local_thread_catalog SET " + field + "=? WHERE thread_id=?").run(value, missing);
  update("source_updated_at", observed / 1000);
  const stillWaiting = async () => {
    await make().refreshChats();
    const s = await j.snapshot();
    assert.equal(s.chatgpt.length, 0);
    assert(s.references[0].attempted);
    await assert.rejects(change({ ...track, threads: [missing] }));
  };
  await stillWaiting();
  update("host_id", account);
  for (const [field, wrong, correct] of [
    ["display_title", "Renamed", title],
    ["project_id", "moved", save.source],
    ["missing_candidate", 1, 0],
    ["source_updated_at", at, observed / 1000],
  ]) {
    update(field, wrong);
    await stillWaiting();
    update(field, correct);
  }
  add(missing, title, "chatgpt:different");
  await stillWaiting();
  db.prepare("DELETE FROM local_thread_catalog WHERE host_id=?").run("chatgpt:different");
  await j.refreshChats();
  assert.equal((await j.snapshot()).chatgpt[0].thread, missing);
});
test("Pause, reader disabled, stop, remove and clear avoid resurrecting automatic checks", async (t) => {
  const { change, j, make, db, add, pause } = await prepareWaiting(t);
  const s = await change(automatic);
  add(missing, chats[1].title);
  db.prepare("UPDATE local_thread_catalog SET source_updated_at=? WHERE thread_id=?").run(
    observed / 1000,
    missing,
  );
  await make({}).refreshChats();
  pause(true);
  await j.refreshChats();
  assert.equal((await j.snapshot()).revision, s.revision);
  assert.equal(catchUp(await j.snapshot(), project).waiting, 0);
  const stopped = await change(cancel);
  assert(!stopped.references[0].attempted);
  pause(false);
  await j.refreshChats();
  assert.equal((await j.snapshot()).chatgpt.length, 1);
  db.prepare("DELETE FROM local_thread_catalog WHERE thread_id=?").run(missing);
  await change(automatic);
  await change({ type: "dropReference", thread: missing });
  assert(!(await j.snapshot()).references);
  await change({ ...save, chats: [chats[1]] });
  assert(!(await j.snapshot()).references[0].attempted);
  await change(automatic);
  await change({ type: "clear", confirm: "ERASE" });
  await make().refreshChats();
  assert(!(await j.snapshot()).references);
  assert.equal((await j.snapshot()).chatgpt.length, 0);
});
test("Automatic matching fails closed for stale targets, hidden account hints and paired access", async (t) => {
  const { change, j, make, pause } = await prepareWaiting(t);
  await assert.rejects(change(automatic, make({})));
  for (const cmd of [
    { ...automatic, accountFrom: uuid() },
    { ...automatic, targets: [...automatic.targets, ...automatic.targets] },
    { ...automatic, targets: [{ ...automatic.targets[0], name: "Changed" }] },
    { ...automatic, targets: [{ thread: missing, name: "Kitchen", project: other }] },
    { ...automatic, owner: account },
  ])
    await assert.rejects(change(cmd));
  pause(true);
  await assert.rejects(change(automatic));
  pause(false);
  for (const command of [automatic, cancel]) {
    const full = { check() {}, work: true, models: true, id: uuid() };
    const req = { id: uuid(), command, revision: (await j.snapshot()).revision };
    await assert.rejects(deviceAction({}, j, full, true, "", req), (e) => e.status === 403);
    await assert.rejects(j.change(req, full));
    await change(command);
  }
});
test("A single selection covers multiple active projects but never enrolls later imports", async (t) => {
  const { change, db, j, add } = await prepareWaiting(t);
  const extra = { thread: uuid(), title: "Plan the week", updated: observed };
  const later = { ...extra, thread: uuid(), title: "Later" };
  const saveOther = { ...save, project: other, name: "Kitchen", source: "g-p-other", chats: [extra] };
  await change(saveOther);
  const s = await change({
    ...automatic,
    targets: [...automatic.targets, { thread: extra.thread, project: other, name: "Kitchen" }],
  });
  assert.equal(s.references.filter((r) => r.attempted).length, 2);
  await change({ ...saveOther, chats: [later] });
  for (const r of [extra, later]) {
    add(r.thread, r.title);
    db.prepare("UPDATE local_thread_catalog SET project_id=?,source_updated_at=? WHERE thread_id=?").run(
      saveOther.source,
      observed / 1000,
      r.thread,
    );
  }
  await j.refreshChats();
  const state = await j.snapshot();
  assert(state.chatgpt.some((w) => w.thread === extra.thread && w.project === other));
  assert(!state.references.find((r) => r.thread === later.thread).attempted);
  assert(state.references.find((r) => r.thread === missing).attempted);
});
test("A quick question includes pending links and tracked counts without calling an enabled text model", async (t) => {
  const { change, j, sent } = await prepareWaiting(t);
  await change(automatic);
  await change({ type: "settings", value: { ...(await j.snapshot()).settings, text: true } });
  const ask = { type: "say", project, text: "What changed on ChatGPT?" };
  const both = (await change(ask)).lines.at(-1).text;
  assert.match(both, /out of 1 tracked/);
  assert.match(both, /1 waiting for a desktop match/);
  await change({ type: "unlinkChat", thread });
  const only = (await change(ask)).lines.at(-1).text;
  assert.match(only, /1 dated link has no confirmed current activity/);
  assert(!only.includes(chats[1].title) && !only.includes(missing) && !only.includes("No active"));
  assert(!(await change({ ...ask, project: other })).lines.at(-1).text.includes("waiting"));
  assert.equal(sent.length, 0);
});

const subscribe = { ...automatic, type: "watchList" };
const refresh = { ...cancel, type: "checkList" };
const unsubscribe = { ...cancel, type: "stopList" };
const listAt = (offset = 1) => ({
  ...file,
  observed: observed + offset,
  groups: [
    {
      ...file.groups[0],
      chats: [chats[0], { ...chats[1], updated: chats[1].updated + offset }],
    },
  ],
});
async function withList(t) {
  const f = await prepareWaiting(t);
  const path = join(f.home, "assistant-chat-list.json");
  const publish = async (data) => writeFile(path, JSON.stringify(data), { mode: 0o600 });
  const ref = async () => (await f.j.snapshot()).references[0];
  await f.change(automatic);
  return { ...f, path, publish, ref };
}
test("List refresh is independently opt-in, metadata only, durable and reviewed against an exact date", async (t) => {
  const { publish, change, ref, j, make, sent, home } = await withList(t);
  const extra = { thread: uuid(), title: "Not selected", updated: observed };
  const data = listAt();
  data.groups[0].chats.push(extra);
  await publish(data);
  await j.refreshChats();
  assert.equal((await ref()).updated, chats[1].updated);
  assert(!(await ref()).list);
  await change(subscribe);
  const first = await ref();
  assert.equal(first.list.state, "matched");
  assert.equal(first.updated, chats[1].updated + 1);
  assert.equal(first.seen, chats[1].updated);
  assert.deepEqual(Object.keys(first.list).sort(), ["checked", "state"]);
  const disk = await readFile(join(home, "assistant.json"), "utf8");
  for (const v of [account, extra.thread, extra.title]) assert(!disk.includes(v));
  await publish(listAt(2));
  await make().refreshChats();
  assert.equal((await ref()).updated, first.updated + 1);
  assert.equal((await ref()).seen, first.seen);
  await assert.rejects(change({ type: "reviewReference", thread: missing, updated: first.updated }));
  const current = await j.snapshot();
  const local = await change({ type: "say", project, text: "What changed on ChatGPT?" });
  assert.match(local.lines.at(-1).text, /1 newer imported date needs review/);
  const read = async (s) =>
    voiceTool(
      "brief",
      { project: "Studio" },
      { get: () => s, refresh: async () => ({ ...s, call: "connected" }), stage() {} },
      true,
    );
  const prefs = { ...current.settings, share: true, shareChatGPT: true };
  assert.equal((await read({ ...current, settings: prefs })).savedReferences, undefined);
  const answer = (await read({ ...current, settings: { ...prefs, shareReferences: true } })).savedReferences;
  assert.equal(answer.newerImportedDates, 1);
  assert(answer.latest[0].changedSinceReview);
  for (const v of [account, extra.thread, missing, thread, extra.title])
    assert(!JSON.stringify(answer).includes(v));
  await change({ type: "reviewReference", thread: missing, updated: first.updated + 1 });
  assert.equal((await ref()).seen, undefined);
  await change(refresh);
  assert.equal((await ref()).seen, undefined);
  await change(unsubscribe);
  assert(!(await ref()).list);
  await publish(listAt(3));
  await make().refreshChats();
  assert.equal((await ref()).updated, first.updated + 1);
  assert((await ref()).attempted);
  assert.equal(sent.length + current.usage.calls + current.usage.turns + current.jobs.length, 0);
});
test("Missing, malformed, oversized, shared and linked list files are refused without disrupting the desktop reader", async (t) => {
  const { change, ref, path, home, publish, j } = await withList(t);
  await assert.rejects(change(subscribe), /Add assistant-chat-list/);
  await publish(listAt());
  await change(subscribe);
  const first = await ref();
  const check = async (state) => {
    await j.refreshChats();
    const r = await ref();
    assert.equal(r.list.state, state);
    assert.equal(r.observed, first.observed);
    assert.equal(r.updated, first.updated);
    assert.equal((await j.snapshot()).chatgpt[0].state, "baseline");
  };
  await publish({ ...listAt(2), messages: [] });
  await check("invalid");
  await writeFile(path, " ".repeat(131073));
  await check("invalid");
  await publish(listAt(2));
  await chmod(path, 0o644);
  await check("invalid");
  await chmod(path, 0o600);
  const otherPath = join(home, "second.json");
  await hardlink(path, otherPath);
  await check("invalid");
  await rm(path);
  await check("missing");
  await symlink(otherPath, path);
  await check("invalid");
  await rm(path);
  await publish({ ...file, observed: at * 1000, groups: [{ ...file.groups[0], chats: [chats[0]] }] });
  await check("expired");
});
test("A list cannot bind another account, bypass a conflicting local record or move dates back", async (t) => {
  const { change, ref, publish, j, set, add } = await withList(t);
  await publish(listAt(3));
  await change(subscribe);
  const first = await ref();
  const check = async (data, state) => {
    await publish(data);
    await j.refreshChats();
    const r = await ref();
    assert.equal(r.list.state, state);
    assert.equal(r.updated, first.updated);
    assert.equal(r.observed, first.observed);
  };
  await check(listAt(2), "older");
  const conflict = listAt(3);
  conflict.groups[0].chats[1].updated++;
  await check(conflict, "older");
  const backwards = listAt(4);
  backwards.groups[0].chats[1].updated -= 2;
  await check(backwards, "older");
  const rename = listAt(4);
  rename.groups[0].chats[1].title = "Wrong title";
  await check(rename, "mismatch");
  const moved = listAt(4);
  moved.groups.push({ id: "g-p-else", label: "Unrelated", chats: [moved.groups[0].chats.pop()] });
  await check(moved, "mismatch");
  const absent = listAt(4);
  absent.groups[0].chats.shift();
  await check(absent, "account");
  set("host_id", "chatgpt:wrong");
  await check(listAt(4), "account");
  set("host_id", account);
  add(missing, chats[1].title, "chatgpt:wrong");
  await check(listAt(4), "mismatch");
  await change({ type: "unlinkChat", thread });
  assert(!(await ref()).list);
  assert((await ref()).attempted);
});
test("Host-only list controls, stop, inactive projects, and disabled readers cannot advance a reference", async (t) => {
  const { change, ref, publish, j, make, pause } = await withList(t);
  await publish(listAt());
  const deny = async (command) => {
    const access = { check() {}, work: true, models: true, id: uuid() };
    const req = { id: uuid(), revision: (await j.snapshot()).revision, command };
    await assert.rejects(deviceAction({}, j, access, true, "", req), (e) => e.status === 403);
    await assert.rejects(j.change(req, access));
  };
  await deny(subscribe);
  await assert.rejects(change({ ...subscribe, targets: [{ ...automatic.targets[0], name: "Wrong" }] }));
  await change(subscribe);
  await deny(refresh);
  await deny(unsubscribe);
  await deny({ type: "reviewReference", thread: missing, updated: (await ref()).updated });
  const first = await ref();
  await publish(listAt(2));
  pause(true);
  await j.refreshChats();
  await assert.rejects(change(refresh));
  assert.deepEqual(await ref(), first);
  pause(false);
  await make({}).refreshChats();
  assert.deepEqual(await ref(), first);
  await change(cancel);
  await j.refreshChats();
  assert(!(await ref()).list);
  assert.equal((await ref()).updated, first.updated);
});
test("Newly verified desktop chat retains unreviewed dates and drops the private list grant", async (t) => {
  const { change, ref, publish, j, add, db } = await withList(t);
  await publish(listAt(2));
  await change(subscribe);
  const first = await ref();
  add(missing, chats[1].title);
  db.prepare("UPDATE local_thread_catalog SET source_updated_at=? WHERE thread_id=?").run(
    first.updated / 1000,
    missing,
  );
  await j.refreshChats();
  const s = await j.snapshot();
  assert(!s.references);
  assert.equal(s.chatgpt.find((w) => w.thread === missing).state, "changed");
  await change({ type: "reviewChat", thread: missing, updated: first.updated });
  assert.equal((await j.snapshot()).chatgpt.find((w) => w.thread === missing).state, "baseline");
});
test("An example with a different activity timestamp only proves identity. The list must postdate the actual desktop record", async (t) => {
  const { change, publish, ref, set, j } = await withList(t);
  const data = listAt(2);
  data.groups[0].chats[0] = { ...chats[0], updated: chats[0].updated - 5213 };
  await publish(data);
  const connected = await change(subscribe);
  assert.equal(connected.chatgpt[0].updated, chats[0].updated);
  assert.equal(connected.chatgpt[0].state, "baseline");
  set("source_updated_at", (observed + 1000) / 1000);
  await j.refreshChats();
  assert.equal((await ref()).list.state, "account");
  assert.equal((await j.snapshot()).chatgpt[0].state, "changed");
});
test("A project pause during a read discards both desktop and list results", async (t) => {
  const { home, change, publish, ref, j } = await withList(t);
  await publish(listAt());
  await change(subscribe);
  const first = await ref();
  const brief = (await j.snapshot()).brief;
  let turn = 0;
  const reader = new Journal(
    home,
    async () => {
      turn++;
      return { ...brief, projects: brief.projects.map((p) => ({ ...p, parked: turn > 1 })) };
    },
    providerConfig(workspace, false, options),
    fetch,
    home,
  );
  await publish(listAt(3));
  await reader.refreshChats();
  assert.equal(turn, 2);
  assert.deepEqual(await ref(), first);
});
