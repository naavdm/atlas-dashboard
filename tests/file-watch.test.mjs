import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { moduleAt } from "./modules.mjs";
const { FileWatch, LocalError } = await moduleAt("src/files.ts");

test("a workspace stamp cannot stand in for another file, a restart, or a concurrent replacement", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-watched-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const watch = new FileWatch();
  const file = join(dir, "calendar.json");
  const read = () => readFile(file, "utf8");
  const fail = async () => assert.fail("unchanged stores should not be read");
  const { stamp: missing } = await watch.read(file, "initial", async () => []);
  assert.deepEqual(await watch.read(file, missing, fail), { stamp: missing, unchanged: true });
  assert.notEqual((await watch.read(join(dir, "other.json"), missing, async () => [])).stamp, missing);
  await writeFile(file, "first");
  const current = await watch.read(file, missing, read);
  assert.equal(current.snapshot, "first");
  assert.notEqual(current.stamp, missing);
  assert.match(current.stamp, /^[a-f0-9]{64}$/);
  assert.deepEqual(await watch.read(file, current.stamp, fail), { stamp: current.stamp, unchanged: true });
  assert.notEqual((await new FileWatch().read(file, current.stamp, read)).stamp, current.stamp);
  const race = await watch.read(file, "initial", async () => {
    const value = await read();
    await writeFile(file + ".next", "later");
    await rename(file + ".next", file);
    return value;
  });
  assert.deepEqual(race, { snapshot: "first", stamp: "" });
  const latest = await watch.read(file, current.stamp, read);
  assert.equal(latest.snapshot, "later");
  assert.notEqual(latest.stamp, current.stamp);
  await assert.rejects(
    watch.read(dir, latest.stamp, fail),
    (e) => e instanceof LocalError && e.status === 503 && !e.message.includes(dir),
  );
});
