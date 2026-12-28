import test from "node:test";
import assert from "node:assert/strict";
import { crc32, deflateSync } from "node:zlib";
import { randomUUID as uuid } from "node:crypto";
import {
  mkdtemp,
  rm,
  mkdir,
  writeFile as write,
  readdir,
  rename,
  symlink,
  link,
  chmod,
  stat,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { moduleAt } from "./modules.mjs";
const writeFile = (file, data) => write(file, data, { mode: 0o600 });
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { providerConfig } = await moduleAt("src/assistant/providers.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { ScreenshotInbox, screenPng } = await moduleAt("src/assistant/screenshot-inbox.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
function png(red = 1, { w = 1, filter = 0, type = 6, extension = "tEXt", size = 5 } = {}) {
  function chunk(key, data) {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length);
    b.write(key, 4);
    data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, -4)), 8 + data.length);
    return b;
  }
  const h = Buffer.alloc(13);
  h.writeUInt32BE(w);
  h.writeUInt32BE(1, 4);
  h[8] = 8;
  h[9] = type;
  const raw = Buffer.alloc(size, 255);
  raw[0] = filter;
  raw[1] = red;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", h),
    chunk(extension, Buffer.from("Location\0hidden")),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
async function fixture(t, { automatic = true } = {}) {
  const scanning = new Set();
  const home = await mkdtemp(join(tmpdir(), "atlas-images-")),
    project = uuid(),
    workspace = uuid();
  const base = briefing(
    { items: [], projects: [{ name: "Studio", id: project, release: "Beta", target: null, milestones: [] }] },
    [],
    { sources: [] },
  );
  const state = { parked: false };
  const source = async () => ({
    ...base,
    projects: state.archived ? [] : base.projects.map((p) => ({ ...p, parked: state.parked })),
  });
  const sessions = [];
  function open(enabled = true) {
    const j = new Journal(
      home,
      source,
      providerConfig(workspace, false, {}),
      () => assert.fail("Unexpected provider"),
      home,
    );
    if (enabled)
      j.enableScreenshots(async (run) => {
        if (!automatic) return;
        const scan = run();
        scanning.add(scan);
        try {
          await scan;
        } finally {
          scanning.delete(scan);
        }
      });
    const tracker = {
      get: async () => ({
        revision: 1,
        items: [],
        projects: [{ name: "Studio", id: project, release: "Beta", target: null, milestones: [] }],
      }),
    };
    j.tasks = () => tracker;
    sessions.push(j);
    return j;
  }
  const j = open();
  t.after(async () => {
    for (const session of sessions) session.screenshots?.close();
    await Promise.allSettled([...scanning]);
    await rm(home, { recursive: true, force: true });
  });
  const command = (action = "connect", folder = null) => ({
    type: "screenshots",
    project,
    action,
    name: "Studio",
    folder,
  });
  const send = async (c, session = j) =>
    session.change({ command: c, id: uuid(), revision: (await session.snapshot()).revision });
  const connect = async () => {
    const result = await send(command());
    const slot = result.config.setup.screenshotFolders[0];
    return { ...slot, dir: join(home, ".atlas-visuals", slot.folder) };
  };
  return { home, project, j, open, command, send, connect, state };
}
const wait = async (j, fn) => {
  const until = Date.now() + 7000;
  do {
    const b = await j.read();
    if (fn(b)) return b;
    await sleep(60);
  } while (Date.now() < until);
  assert.fail("Expected journal update was not received");
};
test("static PNG validation strips ancillary data, bounds inflation, checks CRC, dimensions and filters", async () => {
  for (const b of [png(), png(1, { type: 2, size: 4 })]) {
    const clean = await screenPng(b);
    const file = Buffer.from(clean.split(",")[1], "base64");
    assert(!file.includes("hidden"));
    assert.equal(await screenPng(file), clean);
  }
  const corrupt = png();
  corrupt[45] ^= 4;
  for (const b of [
    corrupt,
    png().subarray(0, -1),
    Buffer.concat([png(), Buffer.from("more")]),
    png(1, { w: 2401 }),
    png(1, { type: 3 }),
    png(1, { filter: 5 }),
    png(1, { size: 100000 }),
    png(1, { extension: "acTL" }),
    Buffer.alloc(2500001),
  ])
    await assert.rejects(screenPng(b));
});
test("the owner links the exact project once, no arbitrary path, device grants or leaked receipts", async (t) => {
  const { home, j, open, project, command, send } = await fixture(t);
  await assert.rejects(send({ ...command(), path: home }), { status: 400 });
  await assert.rejects(send({ ...command(), name: "Other" }), { status: 409 });
  await assert.rejects(send(command(), open(false)), { status: 403 });
  const request = { id: uuid(), revision: 0, command: command() };
  const device = (post = false, body) =>
    deviceAction({ callFor() {} }, j, { models: true, work: true, check() {} }, post, "", body);
  await assert.rejects(device(true, request), { status: 403 });
  const s = await j.change(request);
  const { folder } = s.config.setup.screenshotFolders[0];
  assert.equal((await j.change(request)).config.setup.screenshotFolders[0].folder, folder);
  assert.equal((await stat(join(home, ".atlas-visuals", folder))).mode & 0o777, 0o700);
  assert.equal((await readdir(join(home, ".atlas-visuals"))).length, 1);
  assert(!JSON.stringify(s).includes((await j.read()).screenshotFolders[0].identity));
  assert(!JSON.stringify(s).includes(home));
  assert(!JSON.stringify(await device()).includes(folder));
  await assert.rejects(send(command("disconnect", uuid())), { status: 409 });
  await send({ type: "remember", kind: "note", project, text: "A private note" });
  const copy = await j.historyOperation("export", { revision: (await j.snapshot()).revision, project });
  assert(!JSON.stringify(copy).includes(folder));
});
test("real file events retain versions without taking over a presentation, restarting never restores a deletion", async (t) => {
  const { j, connect, command, send, open, project } = await fixture(t);
  const { dir, folder } = await connect();
  await wait(j, () => !!j.screenshots.live.get(folder)?.watcher);
  await sleep(230);
  const path = join(dir, "Checkout.png");
  await writeFile(path, png());
  const one = await wait(j, (b) => b.visuals.length === 1);
  assert.equal(one.lines.length, 0);
  assert.equal(one.visuals[0].project, project);
  assert.equal(one.visuals[0].title, "Checkout.png");
  assert.equal((await j.image(one.visuals[0].id)).data, await screenPng(png()));
  await writeFile(path, png());
  await send(command("check", folder));
  await wait(j, (b) => !b.screenshotFolders[0].checking);
  assert.equal((await j.read()).visuals.length, 1);
  await writeFile(path, png(3));
  const two = await wait(j, (b) => b.visuals.length === 2);
  assert.equal(two.screenshotFolders[0].received, 2);
  assert.notEqual(two.visuals[0].id, two.visuals[1].id);
  await send({ type: "remove", asset: two.visuals[1].id });
  j.screenshots.close();
  const next = open();
  await next.snapshot();
  await send(command("check", folder), next);
  const after = await wait(next, (b) => !b.screenshotFolders[0].checking);
  assert.deepEqual(after.visuals, one.visuals);
  await assert.rejects(next.image(two.visuals[1].id), { status: 404 });
});
test("parking stops imports, resuming catches up, disconnect is durable and never touches originals", async (t) => {
  const { j, connect, send, state, command } = await fixture(t);
  const { dir, folder } = await connect();
  state.parked = true;
  await j.snapshot();
  assert.equal(j.screenshots.live.size, 0);
  await writeFile(join(dir, "Board.png"), png());
  await j.receiveImages(folder);
  assert.equal((await j.read()).visuals.length, 0);
  state.parked = false;
  await j.snapshot();
  await wait(j, (b) => b.visuals.length === 1);
  await send(command("disconnect", folder));
  assert.equal(j.screenshots.live.size, 0);
  await writeFile(join(dir, "Next.png"), png(3));
  await j.receiveImages(folder);
  assert.equal((await j.read()).visuals.length, 1);
  assert.equal((await readdir(dir)).length, 2);
  assert.notEqual((await connect()).folder, folder);
});
test("link substitution, directory replacement, insecure modes and file limits fail closed", async (t) => {
  const { home, project } = await fixture(t);
  const inbox = new ScreenshotInbox(home, async () => {});
  t.after(() => inbox.close());
  const slot = await inbox.create(project);
  inbox.observe([slot], [{ key: project }]);
  const dir = join(home, ".atlas-visuals", slot.folder),
    outside = join(home, "Outside.png");
  await writeFile(outside, png());
  await link(outside, join(dir, "Hard.png"));
  await symlink(outside, join(dir, "Link.png"));
  await writeFile(join(dir, "Public.png"), png());
  await chmod(join(dir, "Public.png"), 0o666);
  await writeFile(join(dir, ".secret.png"), png());
  await writeFile(join(dir, "Readme.txt"), png());
  assert.deepEqual(await inbox.scan(slot), { added: [], issue: "image" });
  for (let i = 0; i < 9; i++) await writeFile(join(dir, i + ".png"), png());
  assert.deepEqual(await inbox.scan(slot), { added: [], issue: "count" });
  await rename(dir, dir + ".old");
  await mkdir(dir, { mode: 0o700 });
  await writeFile(join(dir, "New.png"), png());
  await assert.rejects(inbox.scan(slot));
  await chmod(join(home, ".atlas-visuals"), 0o755);
  await assert.rejects(inbox.create(project), { status: 409 });
});
test("revoking a folder during decoding wins even if a scan finishes late", async (t) => {
  const { j, connect, command, send } = await fixture(t);
  const { dir, folder } = await connect();
  await writeFile(join(dir, "Board.png"), png());
  const scan = j.screenshots.scan.bind(j.screenshots);
  const paused = Promise.withResolvers(),
    resume = Promise.withResolvers();
  j.screenshots.scan = async (slot) => {
    const result = await scan(slot);
    paused.resolve();
    await resume.promise;
    return result;
  };
  const pending = j.receiveImages(folder);
  await paused.promise;
  await send(command("disconnect", folder));
  resume.resolve();
  await pending;
  assert.equal((await j.read()).visuals.length, 0);
});
test("failure before commit removes only the attempted copy, after commit preserves it", async (t) => {
  // Only the two explicit scans should reach the injected save faults.
  const { home, j, connect } = await fixture(t, { automatic: false });
  const { dir, folder } = await connect();
  await writeFile(join(dir, "Image.png"), png());
  const save = j.save.bind(j);
  j.save = async () => {
    throw Error("write");
  };
  await assert.rejects(j.receiveImages(folder), /write/);
  assert(!(await readdir(home)).some((name) => name.endsWith(".png.json")));
  j.save = async (...args) => {
    await save(...args);
    throw Error("sync");
  };
  await assert.rejects(j.receiveImages(folder), /sync/);
  assert.equal((await j.image((await j.read()).visuals[0].id)).data, await screenPng(png()));
});
test("archived projects cannot be checked but their exact folder can always be disconnected", async (t) => {
  const { j, connect, state, send, command } = await fixture(t);
  const { folder } = await connect();
  const disconnect = { ...command("disconnect", folder), name: null };
  await assert.rejects(send(disconnect), { status: 409 });
  state.archived = true;
  await assert.rejects(send({ ...command("check", folder), name: null }), { status: 409 });
  await assert.rejects(send({ ...disconnect, folder: uuid() }), { status: 409 });
  await send(disconnect);
  state.archived = false;
  assert.deepEqual((await j.snapshot()).config.setup.screenshotFolders, []);
  assert.equal(j.screenshots.live.size, 0);
});
