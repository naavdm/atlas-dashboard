import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID as uuid } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  mkdtemp,
  rm,
  readFile,
  readdir,
  appendFile,
  writeFile,
  rename,
  symlink,
  link,
} from "node:fs/promises";
import samples from "../quality/assistant-codex-sample.cjs";
import { moduleAt } from "./modules.mjs";
const { events, sample } = samples;
const { CodexFeed, codexLinks } = await moduleAt("src/assistant/codex.ts");
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { providerConfig } = await moduleAt("src/assistant/providers.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { blank } = await moduleAt("src/assistant/contracts.ts");
const { voiceTool } = await moduleAt("src/assistant/voice.ts");
async function setup(t) {
  const home = await mkdtemp(join(tmpdir(), "codex-atlas-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const project = uuid(),
    workspace = uuid();
  const source = await sample(home, project);
  return { ...source, home, project, workspace };
}
test("checks just the linked source, no list or raw activity, changed file only", async (t) => {
  const { home, project, link, dir, log } = await setup(t);
  const other = await sample(home, uuid(), "Other", "Unrelated answer");
  await sample(home, project, "Private review", "Do not reveal");
  const before = await readdir(dir);
  let reads = 0;
  const actual = new CodexFeed(home, [link, other.link]);
  const counted = new CodexFeed(home, [link, other.link], (...args) => {
    reads++;
    return actual.readTail(...args);
  });
  const a = await counted.check([project]);
  assert.equal(a.length, 1);
  assert.equal(a[0].output, "Navigation is ready for review.");
  assert.deepEqual(a[0].tools, ["Command · completed"]);
  assert.doesNotMatch(JSON.stringify(a), /private|Unrelated|hidden|temporary|reveal|studio/i);
  await counted.check([project]);
  assert.equal(reads, 1);
  await appendFile(other.log, events(other.link.thread, "Changed unrelated reply"));
  await counted.check([project]);
  assert.equal(reads, 1);
  await appendFile(log, events(link.thread, "Updated answer"));
  assert.equal((await counted.check([project]))[0].output, "Updated answer");
  assert.equal(reads, 2);
  assert.deepEqual(await readdir(dir), before);
  counted.clear();
  await counted.check([project]);
  assert.equal(reads, 3);
});
test("bounded reads attribute a single completed turn and withhold stale, private and corrupt replies", async (t) => {
  const { home, project, link, log } = await setup(t);
  const feed = new CodexFeed(home, [link]);
  const read = async () => (await feed.check([project]))[0];
  const write = async (text) => {
    await writeFile(log, text);
    return read();
  };
  const valid = events(link.thread, "Confirmed");
  assert.equal((await write("x".repeat(300000) + "\n" + valid)).output, "Confirmed");
  assert.equal(
    (await write(valid + " \n" + JSON.stringify({ type: "event_msg", payload: { type: "task_started" } })))
      .state,
    "unconfirmed",
  );
  for (const data of [
    valid + events(uuid(), "Other"),
    valid + events(link.thread, "Conflict").replace("Conflict", "Different"),
    valid + "{",
    valid + events(link.thread, "partial").replace("final_answer", "commentary"),
    valid + "X".repeat(300000),
  ]) {
    assert.equal((await write(data)).output, undefined);
  }
  for (const s of [
    "<think>private</think>",
    "api_key=abcdefgh",
    "Password: hidden",
    "Bearer testnotreal",
    "<analysis>no",
  ]) {
    const item = await write(events(link.thread, s));
    assert.equal(item.state, "withheld");
    assert.equal(item.output, undefined);
  }
  const long = await write(events(link.thread, "A".repeat(9000)));
  assert.equal(long.output.length, 8000);
  assert(long.truncated);
});
test("exact identity and registration required even after caching, archive and links fail closed", async (t) => {
  const { home, project, link: route, log, dbfile, workspace } = await setup(t);
  const feed = new CodexFeed(home, [route]);
  const read = async () => (await feed.check([project]))[0];
  assert.equal((await read()).state, "saved");
  for (const entry of [
    { ...route, cwd: "/different" },
    { ...route, title: "Other" },
  ]) {
    assert.equal((await new CodexFeed(home, [entry]).check([project]))[0].state, "unavailable");
  }
  const db = new DatabaseSync(dbfile);
  db.exec("UPDATE threads SET archived=1");
  assert.equal((await read()).state, "unavailable");
  db.exec("UPDATE threads SET archived=0");
  db.close();
  assert.equal((await read()).state, "saved");
  await rename(log, log + ".test");
  await symlink(log + ".test", log);
  assert.equal((await read()).state, "unavailable");
  await rm(log);
  await link(log + ".test", log);
  assert.equal((await read()).state, "unavailable");
  assert(codexLinks(JSON.stringify([route, { ...route, project: uuid() }])).invalid);
  const env = { ATLAS_ASSISTANT_WORKSPACE: workspace, ATLAS_ASSISTANT_CODEX: JSON.stringify([route]) };
  assert.deepEqual(providerConfig(workspace, true, env).config.codex, []);
  assert.deepEqual(providerConfig(uuid(), false, env).config.codex, []);
  assert.deepEqual(providerConfig(workspace, false, env).config.codex, [project]);
  assert(!JSON.stringify(providerConfig(workspace, false, env).config).includes(route.thread));
});
test("local consent, project ownership, distinct provider consent, scheduled refresh and revocation", async (t) => {
  const { home, project, workspace, link } = await setup(t);
  const tab = await sample(home, project, "Testing", "Test notes", 1735690900);
  const routes = [link, tab.link];
  const env = {
    ATLAS_ASSISTANT_WORKSPACE: workspace,
    ATLAS_ASSISTANT_CODEX: JSON.stringify(routes),
    ATLAS_ASSISTANT_CHAT_URL: "http://127.0.0.1:8080/v1/chat/completions",
    ATLAS_ASSISTANT_MODEL: "fixture",
  };
  const topic = { name: "Studio", id: project, milestones: [], target: null, release: "Beta" };
  let selected = topic;
  const source = async () => briefing({ items: [], projects: [selected] }, [], { sources: [] });
  const sent = [];
  const journal = new Journal(
    home,
    source,
    providerConfig(workspace, false, env),
    async (url, opts) => {
      sent.push(opts.body);
      return Response.json({ choices: [{ message: { content: "Checked" } }] });
    },
    home,
  );
  const change = async (command) =>
    journal.change({ id: uuid(), revision: (await journal.snapshot()).revision, command });
  const settings = async (patch) => change({ type: "settings", value: { ...blank().settings, ...patch } });
  await assert.rejects(journal.updates({ project }));
  await assert.rejects(settings({ shareCodex: true }));
  await settings({ readCodex: true, text: true, share: true });
  await journal.refreshCodex();
  assert.equal(sent.length, 0);
  assert.equal(journal.codex.cache.size, 2);
  const a = await journal.updates({ project });
  assert.equal(a.length, 2);
  assert.equal(a[0].title, "Testing");
  await assert.rejects(journal.updates({ project, path: "/tmp/elsewhere" }));
  await assert.rejects(journal.updates({ project: uuid() }));
  await assert.rejects(journal.updates({ project }, true));
  await assert.rejects(journal.call({ type: "codex", project, id: uuid() }));
  const ask = () => change({ type: "say", text: "What's the latest Codex update on Studio?", project: "" });
  await ask();
  assert(!sent[0].includes("Test notes"));
  await settings({ readCodex: true, share: true, shareCodex: true, text: true });
  await ask();
  assert(sent[1].includes("Test notes"));
  assert(!sent[1].includes(link.thread));
  assert(!sent[1].includes(link.cwd));
  const snap = await journal.snapshot();
  let accessed = 0;
  const hooks = {
    get: () => snap,
    refresh: async () => ({ ...snap, call: "connected" }),
    stage: () => {},
    codex: async (key) => {
      accessed++;
      assert.equal(key, project);
      return { checked: true };
    },
  };
  assert.deepEqual((await voiceTool("brief", { project: "Studio" }, hooks, false)).codex, { checked: true });
  snap.settings.shareCodex = false;
  assert.equal((await voiceTool("brief", { project: "Studio" }, hooks, false)).codex, undefined);
  assert.equal(accessed, 1);
  assert.doesNotMatch(await readFile(join(home, "assistant.json"), "utf8"), /Test notes|Navigation is ready/);
  selected = { ...topic, id: uuid() };
  await assert.rejects(journal.updates({ project }));
  selected = topic;
  await settings({});
  assert.equal(journal.codex.cache.size, 0);
  await assert.rejects(journal.updates({ project }));
});
test("migration selects exact local matches, rejects duplicate identities and never carries over old private settings", async (t) => {
  const { previousLinks } = await moduleAt("src/assistant/contracts.ts");
  const { link, project } = await setup(t);
  const old = {
    hostId: "local",
    projectName: "Studio",
    threadId: link.thread,
    threadTitle: link.title,
    cwd: link.cwd,
    projectId: uuid(),
    private: "skip me",
  };
  const data = {
    version: 1,
    executable: "ignored",
    targets: [old, { ...old, hostId: "remote" }, { ...old, projectName: "Studio Plus" }],
  };
  assert.deepEqual(previousLinks(data, project, "Studio"), [link]);
  assert.deepEqual(previousLinks(data, project, "Nothing"), []);
  assert.throws(() => previousLinks({ ...data, targets: [old, old] }, project, "Studio"));
  assert.throws(() =>
    previousLinks({ ...data, targets: [{ ...old, cwd: "/test/../elsewhere" }] }, project, "Studio"),
  );
});
