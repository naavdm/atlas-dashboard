import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { moduleAt } from "./modules.mjs";
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { providerConfig } = await moduleAt("src/assistant/providers.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
async function setup(t) {
  const home = await mkdtemp(join(tmpdir(), "atlas-screen-"));
  const project = uuid(),
    other = uuid(),
    workspace = uuid();
  const source = async () =>
    briefing(
      {
        items: [],
        projects: [project, other].map((id, i) => ({
          name: i ? "Field" : "Studio",
          id,
          target: null,
          milestones: [],
          release: "Beta",
        })),
      },
      [],
      { sources: [] },
    );
  const open = () =>
    new Journal(
      home,
      source,
      providerConfig(workspace, false, {}),
      () => assert.fail("Unexpected provider"),
      home,
    );
  const j = open();
  t.after(async () => {
    j.stopPresentation();
    await rm(home, { recursive: true, force: true });
  });
  const send = async (command) => j.change({ id: uuid(), revision: (await j.snapshot()).revision, command });
  const create = async (p, kind, title, content) =>
    (await send({ type: "visual", kind, project: p, title, content })).visuals.at(-1).id;
  const asset = await create(project, "concept", "Private roadmap", "Sketch\nTest\nPublish");
  const compare = await create(project, "document", "Private outline", "Keep this document local.");
  const outsider = await create(other, "document", "Other", "Different project");
  const key = uuid();
  const view = { asset, compare, x: 50, y: 50, step: 2, zoom: 1, comparePassage: { start: 0, end: 4 } };
  const begin = { type: "begin", key, view },
    stop = { type: "stop", key };
  const move = (n, change = {}) => ({ type: "move", n, key, view: { ...view, ...change } });
  const { revision, callVersion } = await j.snapshot();
  const wait = (cursor = "first") => j.wait(revision, callVersion, cursor);
  const paired = (who, c) =>
    deviceAction({}, j, who, !!c, c ? "/screen" : "/wait/" + revision + "/" + callVersion + "/first", c);
  const file = () => readFile(join(home, "assistant.json"), "utf8");
  return { j, view, compare, outsider, move, begin, stop, send, paired, wait, file, key, open, project };
}
test("a viewer receives only positions, reads no repeated histories and never advances the journal", async (t) => {
  const { j, view, wait, file, key, begin, move, stop } = await setup(t);
  const before = await file();
  const first = await wait();
  assert.deepEqual(first, { changed: false, screen: { cursor: "idle" } });
  const wake = wait("idle");
  await j.presentScreen(begin);
  const start = await wake;
  assert.equal(start.changed, false);
  assert.deepEqual(start.screen.view, view);
  assert(!JSON.stringify(start).includes(key));
  assert(!JSON.stringify(start).includes("Private"));
  assert(!JSON.stringify(start).includes("document"));
  const original = j.read;
  j.read = () => assert.fail("A motion event reread the journal");
  const pending = wait(start.screen.cursor);
  await j.presentScreen(move(1));
  assert.equal(j.screen.read().cursor, start.screen.cursor);
  await j.presentScreen(move(2, { step: 3, zoom: 2, x: 63 }));
  const update = await pending;
  assert.equal(update.screen.view.zoom, 2);
  assert.equal(update.screen.view.step, 3);
  assert.equal(update.screen.view.x, 63);
  assert.equal(update.changed, false);
  const last = wait(update.screen.cursor);
  await j.presentScreen(stop);
  assert.deepEqual(await last, first);
  j.read = original;
  assert.equal(await file(), before);
});
test("rejects cross-project comparisons, invalid focus, private labels and unexpected data", async (t) => {
  const { j, view, outsider, begin, wait } = await setup(t);
  for (const [changes, status] of [
    [{ compare: outsider }, 409],
    [{ compare: view.asset }, 409],
    [{ compare: uuid() }, 409],
    [{ asset: uuid() }, 409],
    [{ step: 4 }, 409],
    [{ passage: { start: 0, end: 1 } }, 409],
    [{ comparePassage: { start: 0, end: 150 } }, 409],
    [{ marks: [{ label: "Personal", x: 50, y: 50 }] }, 400],
    [{ content: "Do not send" }, 400],
    [{ zoom: 12 }, 400],
  ])
    await assert.rejects(j.presentScreen({ ...begin, view: { ...view, ...changes } }), { status });
  assert.equal((await wait()).screen.cursor, "idle");
});
test("stale or reordered controls cannot move, stop or hijack another presentation", async (t) => {
  const { j, view, begin, move, stop, wait } = await setup(t);
  await j.presentScreen(begin);
  await assert.rejects(j.presentScreen({ ...begin, key: uuid() }), { status: 409 });
  await j.presentScreen(move(5, { step: 1 }));
  for (const command of [
    move(2),
    move(5),
    { ...move(7), key: uuid() },
    move(8, { compare: undefined, comparePassage: undefined }),
    move(9, { asset: view.compare }),
  ])
    await assert.rejects(j.presentScreen(command), { status: 409 });
  await j.presentScreen({ ...stop, key: uuid() });
  assert.equal((await wait()).screen.view.step, 1);
  await j.presentScreen(stop);
  await j.presentScreen({ ...begin, key: uuid() });
  await j.presentScreen(stop);
  assert.deepEqual((await wait()).screen.view, view);
});
test("device permission revocation ends a live view and a second device cannot impersonate the sender", async (t) => {
  const { j, begin, move, stop, paired } = await setup(t);
  let granted = true;
  const phone = {
    id: uuid(),
    models: false,
    work: false,
    check() {
      if (!granted) throw Error("revoked");
    },
  };
  const tablet = { ...phone, id: uuid(), check() {} };
  await paired(phone, begin);
  await assert.rejects(paired(tablet, move(1)), { status: 409 });
  await assert.rejects(j.presentScreen(move(1)), { status: 409 });
  await paired(tablet, stop);
  assert.equal((await paired(tablet)).screen.view.step, 2);
  await paired(phone, move(1, { step: 3 }));
  assert.equal((await paired(tablet)).screen.view.step, 3);
  granted = false;
  assert.equal((await paired(tablet)).screen.cursor, "idle");
  await assert.rejects(paired(phone, begin), /revoked/);
});
test("lost presenters expire, a restarted server starts empty and deletion ends the view immediately", async (t) => {
  const { j, open, begin, move, compare, send, wait } = await setup(t);
  let time = 0;
  j.screen.now = () => time;
  await j.presentScreen(begin);
  time = 20000;
  await j.presentScreen(move(1));
  time = 24000;
  assert((await wait()).screen.view);
  const other = open();
  assert.equal(
    (await other.wait((await other.snapshot()).revision, undefined, "first")).screen.cursor,
    "idle",
  );
  time = 44000;
  assert.equal((await wait()).screen.cursor, "idle");
  await assert.rejects(j.presentScreen(move(2)), { status: 409 });
  await assert.rejects(j.presentScreen(begin), { status: 409 });
  await j.presentScreen({ ...begin, key: uuid() });
  await send({ type: "remove", asset: compare });
  assert.equal((await wait()).screen.cursor, "idle");
});
test("ordinary journal listeners ignore movements and join the same saved update as live viewers", async (t) => {
  const { j, begin, move, project, send } = await setup(t);
  const s = await j.snapshot();
  let notified = false;
  const regular = j.wait(s.revision, s.callVersion).then((r) => {
    notified = true;
    return r;
  });
  await j.presentScreen(begin);
  await j.presentScreen(move(1, { zoom: 3 }));
  assert(!notified);
  const live = j.wait(s.revision, s.callVersion, j.screen.read().cursor);
  await send({ type: "remember", kind: "decision", text: "A new decision", project });
  assert.deepEqual(await regular, { changed: true });
  const update = await live;
  assert.equal(update.changed, true);
  assert.equal(update.screen.view.zoom, 3);
  assert.equal(j.listeners.size, 0);
  assert.equal(j.screen.viewers.size, 0);
});
test("an early stop or a late duplicate start never revives a cancelled presentation", async (t) => {
  const { j, stop, begin, wait } = await setup(t);
  await j.presentScreen(stop);
  await assert.rejects(j.presentScreen(begin), { status: 409 });
  assert.equal((await wait()).screen.cursor, "idle");
  const key = uuid();
  await j.presentScreen({ ...begin, key });
  await j.presentScreen({ ...stop, key });
  await assert.rejects(j.presentScreen({ ...begin, key }), { status: 409 });
  assert.equal((await wait()).screen.cursor, "idle");
});
