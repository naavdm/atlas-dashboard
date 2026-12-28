import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID as uuid } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, rename, symlink, chmod } from "node:fs/promises";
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
    briefing({ items: [], projects: [paused ? { ...item, tracking: { status: "paused" } } : item] }, [], {
      sources: [],
    });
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
test("explicit workspace and opt-in are required, one selected chat never imports messages or other titles", async (t) => {
  const { home, j, change, make, sent } = await fixture(t);
  assert(!providerConfig(workspace, true, options).config.catalogue);
  assert(!providerConfig(uuid(), false, options).config.catalogue);
  await assert.rejects(change(link, make({})));
  await assert.rejects(change({ ...link, title: "Wrong" }));
  await assert.rejects(change({ ...link, project: uuid() }));
  await assert.rejects(change({ ...link, thread: "https://chatgpt.com/c/" + thread }));
  let s = await change(link);
  assert.equal(s.chatgpt.length, 1);
  assert.equal(s.chatgpt[0].state, "baseline");
  assert.equal(s.chatgpt[0].updated, at * 1000);
  assert.equal(s.lines.length + s.jobs.length, 0);
  assert(!JSON.stringify(s).includes("binding"));
  const body = await readFile(join(home, "assistant.json"), "utf8");
  for (const v of ["Other private chat", account, "g-p-design"]) assert(!body.includes(v));
  await assert.rejects(change(link));
  await assert.rejects(
    deviceAction({}, j, { check() {}, models: true, work: true }, true, "", {
      id: uuid(),
      revision: s.revision,
      command: { type: "unlinkChat", thread },
    }),
    { status: 403 },
  );
  assert.equal(sent.length, 0);
});
test("change survives restart, review requires the same source version, then disconnect stops checks", async (t) => {
  const { j, make, set, change, sent } = await fixture(t);
  const first = await change(link);
  const listener = j.wait(first.revision);
  set("source_updated_at", at + 1);
  await j.refreshChats();
  assert((await listener).changed);
  const again = make();
  let s = await again.snapshot();
  assert.equal(s.chatgpt[0].state, "changed");
  const old = { type: "reviewChat", thread, updated: (at + 1) * 1000 };
  set("source_updated_at", at + 2);
  await assert.rejects(change(old, again));
  s = await change({ type: "checkChats", project }, again);
  assert.equal(s.chatgpt[0].updated, (at + 2) * 1000);
  await assert.rejects(change(old, again));
  s = await change({ ...old, updated: (at + 2) * 1000 }, again);
  assert.equal(s.chatgpt[0].state, "baseline");
  s = await change({ type: "unlinkChat", thread }, again);
  await again.refreshChats();
  assert.equal((await again.snapshot()).revision, s.revision);
  assert.equal(s.chatgpt.length + sent.length, 0);
});
test("renamed, moved, missing, stale, future and ambiguous sources remain unverified", async (t) => {
  const { change, set, add } = await fixture(t);
  await change(link);
  for (const [field, bad, good] of [
    ["display_title", "new", title],
    ["host_id", "chatgpt:another", account],
    ["project_id", "moved", "g-p-design"],
    ["missing_candidate", 1, 0],
    ["source_updated_at", at - 1, at],
    ["source_updated_at", Date.now() / 1000 + 120, at],
  ]) {
    set(field, bad);
    const s = await change({ type: "checkChats", project });
    assert.equal(s.chatgpt[0].state, "unknown");
    assert.equal(s.chatgpt[0].updated, undefined);
    set(field, good);
  }
  add(thread, title, "chatgpt:other");
  assert.equal((await change({ type: "checkChats", project })).chatgpt[0].state, "unknown");
});
test("paused projects skip refresh and clearing the private journal removes watches", async (t) => {
  const { change, pause, j, set } = await fixture(t);
  const s = await change(link);
  pause(true);
  set("source_updated_at", at + 1);
  await j.refreshChats();
  const paused = await j.snapshot();
  assert.equal(paused.revision, s.revision);
  assert.equal(paused.chatgpt[0].state, "paused");
  await assert.rejects(change({ type: "checkChats", project }));
  pause(false);
  await j.refreshChats();
  assert.equal((await j.snapshot()).chatgpt[0].state, "changed");
  assert.equal((await change({ type: "clear", confirm: "ERASE" })).chatgpt.length, 0);
});
test("no model use during checks, text and live summaries share only when enabled", async (t) => {
  const { j, change, sent, set } = await fixture(t);
  await change(link);
  set("source_updated_at", at + 1);
  await j.refreshChats();
  const ask = { type: "say", project, text: "What's changed on ChatGPT?" };
  const data = await change(ask);
  assert.match(data.lines.at(-1).text, /1 changed/);
  assert.equal(sent.length, 0);
  const settings = { ...data.settings, text: true, share: true };
  const live = async () => {
    const s = { ...(await j.snapshot()), call: "connected" };
    return voiceTool("brief", { project: "Studio" }, { get: () => s, refresh: async () => s }, false);
  };
  await change({ type: "settings", value: settings });
  assert.equal((await live()).chatgpt, undefined);
  // A direct status lookup uses the local catalogue even with a text
  // model enabled. Exercise provider sharing with a request for advice.
  assert.match((await change(ask)).lines.at(-1).text, /1 changed/);
  assert.equal(sent.length, 0);
  const advice = { ...ask, text: "Which ChatGPT change would you follow up on and why?" };
  await change(advice);
  assert.equal(sent.length, 1);
  assert(!sent[0].includes(title));
  await change({ type: "settings", value: { ...settings, shareChatGPT: true } });
  const reply = await live();
  assert.equal(reply.chatgpt.changed, 1);
  assert.equal(reply.chatgpt.items[0].title, title);
  assert.match((await change(ask)).lines.at(-1).text, /1 changed/);
  assert.equal(sent.length, 1);
  await change(advice);
  assert.equal(sent.length, 2);
  assert(sent[1].includes(title));
  for (const forbidden of [thread, account, "Other private chat", "g-p-design"])
    assert(!sent[1].includes(forbidden));
  await assert.rejects(
    change({ type: "settings", value: { ...settings, shareChatGPT: true, share: false } }),
  );
});
test("unsafe file permissions and substituted links fail closed", async (t) => {
  const { file, change } = await fixture(t);
  await chmod(file, 0o666);
  await assert.rejects(change(link));
  await chmod(file, 0o600);
  await rename(file, file + ".other");
  await symlink(file + ".other", file);
  await assert.rejects(change(link));
});
