import { test } from "node:test";
import { createHash, randomUUID as uuid } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";

const route = "/api/workspace/startup";
const path = (kind, id) => "/api/workspace/atlas/owner/" + kind + "/" + id;
async function fixture(t) {
  const local = await isolated(t);
  const { root, companyId: id, send } = local;
  const dir = join(root, id);
  const connections = join(dir, "connections.json"),
    calendars = join(dir, "calendars.json");
  const feed = {
    name: "Schedule",
    color: "mint",
    checked: 0,
    refreshed: 0,
    visible: true,
    events: [],
    failed: false,
  };
  const reader = (enabled) => ({
    auth: false,
    config: { id: uuid(), label: "Example", source: "github", target: "test/repo", enabled, minutes: 60 },
  });
  await send("todos", {
    action: "create",
    title: "Keep the task",
    project: "",
    id: uuid(),
    expectedRevision: 0,
    dueDate: null,
    requestId: uuid(),
  });
  await writeFile(
    connections,
    JSON.stringify({ version: 1, entries: [reader(true), reader(false)], audit: [] }),
  );
  await writeFile(
    calendars,
    JSON.stringify({
      version: 1,
      calendars: [
        { ...feed, id: uuid(), provider: "ics", source: "https://example.invalid/calendar.ics" },
        {
          ...feed,
          id: uuid(),
          provider: "file",
          source: "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n",
        },
      ],
      audit: [],
    }),
  );
  const point = await send("recovery", { action: "snapshot", label: "One" });
  return { ...local, connections, calendars, point, copy: join(root, "recovery", point.id) };
}
const names = async (root) => (await readdir(root)).sort();
for (const [policy, enabled, visible] of [
  [undefined, [false, false], [false, true]],
  ["saved", [true, false], [true, true]],
  ["exclude", [], []],
]) {
  test(
    "normal recovery · " +
      (policy ?? "default paused") +
      " scopes restoration without editing the saved files",
    async (t) => {
      const { root, copy, companyId, point, send, restart } = await fixture(t);
      const original = await readFile(join(copy, "connections.json"));
      const current = await names(root);
      await send("recovery", { action: "restore", id: point.id, sources: "sure" }, 400);
      assert.deepEqual(await names(root), current);
      const next = await send("recovery", { action: "restore", id: point.id, sources: policy });
      assert.notEqual(next.id, companyId);
      await restart();
      assert.deepEqual(
        (await send(path("todos", next.id))).items.map((t) => t.title),
        ["Keep the task"],
      );
      assert.deepEqual(
        (await send(path("connections", next.id))).sources.map((s) => s.config.enabled),
        enabled,
      );
      const rows = await send(path("calendars", next.id));
      assert.deepEqual(
        rows.map((c) => c.visible),
        visible,
      );
      assert(!JSON.stringify(rows).includes("example.invalid"));
      assert.deepEqual(await readFile(join(copy, "connections.json")), original);
      if (!enabled.length)
        assert.deepEqual(
          (await names(join(root, next.id))).filter((n) => /^(connections|calendars)/.test(n)),
          [],
        );
      assert.equal((await send(path("recovery", next.id), { action: "check", id: point.id })).id, point.id);
    },
  );
}

test("automatic point with an invalid optional store offers a verified core-only restore", async (t) => {
  const { send, connections, companyId, root, restart } = await fixture(t);
  const archive = await send("portable");
  await writeFile(connections, "{bad");
  const { id, point } = await send("recovery", { action: "import", archive });
  const list = await names(root),
    endpoint = path("recovery", id);
  const message = (await send(endpoint, { action: "check", id: point.id }, 422)).error;
  assert.match(message, /without.*sources/i);
  assert(!message.includes("bad"));
  await send(endpoint, { action: "restore", id: point.id }, 422);
  assert.deepEqual(await names(root), list);
  assert.equal((await send("/api/companies"))[0].id, id);
  const restored = await send(endpoint, { action: "restore", id: point.id, sources: "exclude" });
  await restart();
  assert.equal((await send(path("todos", restored.id))).items.length, 1);
  assert.deepEqual(await send(path("calendars", restored.id)), []);
  assert.deepEqual((await send(path("connections", restored.id))).sources, []);
  assert.equal(await readFile(join(root, "recovery", point.id, "connections.json"), "utf8"), "{bad");
  assert.equal(await readFile(join(root, companyId, "connections.json"), "utf8"), "{bad");
});

test("recovery never claims a checksum-only pass for an invalid core file or installs an unlisted copy", async (t) => {
  const { copy, point, send, root } = await fixture(t);
  const file = join(copy, "todos.json");
  const manifest = join(copy, "manifest.json"),
    data = JSON.parse(await readFile(manifest, "utf8"));
  const broken = Buffer.from("{}");
  data.point.size += broken.length - (await readFile(file)).length;
  data.files.find((r) => r.name === "todos").hash = createHash("sha256").update(broken).digest("hex");
  await writeFile(file, broken);
  await writeFile(manifest, JSON.stringify(data));
  const before = await names(root);
  await send("recovery", { action: "check", id: point.id }, 400);
  await send("recovery", { action: "restore", id: point.id, sources: "exclude" }, 400);
  assert.deepEqual(await names(root), before);
});

test("late hash failure and partial snapshot leave no abandoned private copies", async (t) => {
  const { copy, point, send, root, connections } = await fixture(t);
  const before = await names(root);
  await writeFile(join(copy, "connections.json"), "{}");
  await send("recovery", { action: "restore", id: point.id }, 400);
  assert.deepEqual(await names(root), before);
  // A pre-existing incomplete folder belongs to a different attempt and is out of bounds.
  await mkdir(join(root, "recovery", ".pending-" + uuid()));
  const saved = await names(join(root, "recovery"));
  const archive = await send("portable");
  const { rename } = await import("node:fs/promises");
  await rename(connections, connections + ".test");
  await mkdir(connections);
  await send("recovery", { action: "import", archive }, 400);
  assert.deepEqual(await names(join(root, "recovery")), saved);
  assert.deepEqual(await names(root), before);
});

for (const policy of [undefined, "exclude", "saved"]) {
  test(
    "startup restore · " + (policy ?? "paused") + " uses the same policy with an active challenge",
    async (t) => {
      const { point, send, companyId, root, restart } = await fixture(t);
      await writeFile(join(root, companyId, "layouts.json"), "{}");
      await restart();
      const { challenge } = await send(route);
      const { id } = await send(route, { challenge, id: point.id, action: "restore", sources: policy });
      await restart();
      assert.equal((await send(path("todos", id))).items.length, 1);
      const connections = (await send(path("connections", id))).sources;
      const schedules = await send(path("calendars", id));
      assert.deepEqual(
        connections.map((s) => s.config.enabled),
        policy === "exclude" ? [] : [policy === "saved", false],
      );
      assert.deepEqual(
        schedules.map((s) => s.visible),
        policy === "exclude" ? [] : [policy === "saved", true],
      );
      assert.equal(await readFile(join(root, companyId, "layouts.json"), "utf8"), "{}");
    },
  );
}
