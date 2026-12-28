import pkg from "../package.json" with { type: "json" };
import { moduleAt } from "./modules.mjs";
const { cardIds, cards } = await moduleAt("src/shared/cards.ts");
const lane = (name) => cardIds.filter((id) => cards[id].lane === name);
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Server } from "node:http";

test("desktop transport is offline, scoped and persistent", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-desktop-"));
  const old = process.env.ATLAS_DESKTOP_DATA;
  process.env.ATLAS_DESKTOP_DATA = dir;
  Object.defineProperty(process.versions, "electron", { value: "test", configurable: true });
  t.after(async () => {
    delete process.versions.electron;
    if (old === undefined) delete process.env.ATLAS_DESKTOP_DATA;
    else process.env.ATLAS_DESKTOP_DATA = old;
    await rm(dir, { recursive: true, force: true });
  });
  const listen = t.mock.method(Server.prototype, "listen", () => assert.fail("desktop opened a port"));
  const { desktopRequest } = await import("../dist/server.mjs?desktop");
  const url = "https://atlas.invalid";
  const request = (path, data) =>
    new Request(
      url + path,
      data && {
        method: "POST",
        headers: { "X-Atlas-Client": pkg.version, "content-type": "application/json" },
        body: JSON.stringify(data),
      },
    );
  assert.equal((await desktopRequest(new Request("https://elsewhere.invalid/api/companies"))).status, 403);
  assert.equal((await desktopRequest(request("/"))).status, 200);
  assert.equal(
    (await desktopRequest(request("/atlas/horizon.svg"))).headers.get("content-type"),
    "image/svg+xml",
  );
  for (const weight of ["Regular", "Medium", "SemiBold"]) {
    const font = await desktopRequest(request("/fonts/inter/Inter-" + weight + ".woff2"));
    assert.equal(font.status, 200);
    assert.equal(font.headers.get("content-type"), "font/woff2");
    assert.equal(Buffer.from(await font.arrayBuffer()).toString("ascii", 0, 4), "wOF2");
  }
  assert.equal((await desktopRequest(request("/workspace.json"))).status, 404);
  const post = (data) => desktopRequest(request("/api/workspace/setup", data));
  assert.equal((await post({ name: "x".repeat(2200) })).status, 413);
  const input = { name: "Test workspace", starter: "full" };
  assert.equal((await post(input)).status, 201);
  assert.equal((await post(input)).status, 409);
  const reopened = await import("../dist/server.mjs?restart");
  const companies = await reopened.desktopRequest(request("/api/companies"));
  const [workspace] = await companies.json();
  assert.equal(workspace.name, input.name);
  const saved = await reopened.desktopRequest(
    request("/api/workspace/atlas/owner/home-layouts/" + workspace.id),
  );
  const {
    preferences: { layout },
  } = await saved.json();
  assert.deepEqual(layout.hidden, cardIds);
  assert.deepEqual(layout.lanes, {
    left: ["quota", "projects", "clock", ...lane("left")],
    center: ["twin", "year", "deadline", "focus", ...lane("center")],
    right: ["todos", "calendar", "custom", "note", ...lane("right")],
  });
  assert.equal(layout.sizes.todos, "large");
  assert.equal(layout.sizes.twin, "large");
  const calendars = "/api/workspace/atlas/owner/calendars/" + workspace.id;
  const file = {
    action: "add",
    name: "Team",
    color: "mint",
    provider: "file",
    source: "BEGIN:VCALENDAR\nVERSION:2.0\nX-WR-CALNAME:private marker\nEND:VCALENDAR",
  };
  assert.equal((await desktopRequest(request(calendars + "other", file))).status, 404);
  assert.equal((await desktopRequest(request(calendars, { ...file, source: "bad file" }))).status, 400);
  const stored = await desktopRequest(request(calendars, file));
  assert.equal(stored.status, 200);
  const [calendar] = await stored.json();
  assert.equal(calendar.name, "Team");
  assert.equal("source" in calendar, false);
  assert.equal((await desktopRequest(request("/calendars.json"))).status, 404);
  assert.equal((await desktopRequest(request("/calendar-worker.mjs"))).status, 404);
  assert.equal((await desktopRequest(request(calendars, { action: "remove", id: calendar.id }))).status, 200);
  assert.equal(listen.mock.callCount(), 0);
});
