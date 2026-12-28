import pkg from "../package.json" with { type: "json" };
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

test("isolated Atlas workspace", { skip: process.platform === "win32", timeout: 30000 }, async (t) => {
  const home = await mkdtemp(join(tmpdir(), "atlas-test-"));
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = String(socket.address().port);
  await new Promise((resolve) => socket.close(resolve));
  const origin = "http://127.0.0.1:" + port;
  let child;
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill();
    await exited;
  }
  t.after(async () => {
    await stop();
    await rm(home, { recursive: true, force: true });
  });
  async function start() {
    child = spawn("./atlas", ["--no-open"], {
      env: { PATH: process.env.PATH, HOME: home, ATLAS_PORT: port },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const [line] = await Promise.race([once(child.stdout, "data"), once(child, "exit")]);
    assert.equal(String(line).trim(), "Atlas is ready at " + origin);
  }
  const get = (path) => fetch(origin + path);
  const post = (path, data, from = origin) =>
    fetch(origin + path, {
      method: "POST",
      headers: { "X-Atlas-Client": pkg.version, "Content-Type": "application/json", ...(from && { Origin: from }) },
      body: JSON.stringify(data),
    });
  const setup = "/api/workspace/setup";
  const starter = { name: "Test space", starter: "overview" };
  const base = "/api/workspace/atlas/owner/";
  await start();
  await t.test("only the published assets and API are available", async () => {
    const page = await get("/");
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.match(page.headers.get("content-security-policy"), /connect-src 'self'/);
    assert.equal(page.headers.get("x-frame-options"), "SAMEORIGIN");
    const shell = await page.text();
    const bootCode = shell.match(/<script>([\s\S]+?)<\/script>/)?.[1];
    assert.match(bootCode, /atlas:launch-ready/);
    const hash = createHash("sha256").update(bootCode).digest("base64");
    const executable = page.headers
      .get("content-security-policy")
      .split(";")
      .find((rule) => rule.trim().startsWith("script-src"));
    assert.equal(executable.trim(), "script-src 'self' 'sha256-" + hash + "'");
    assert.match(shell, /class="atlas-launch-logo" src="data:image\/svg\+xml;base64,/);
    assert.deepEqual(await (await get("/api/companies")).json(), []);
    for (const path of [
      "/server.mjs",
      "/workspace.js",
      "/shared.js",
      "/part-AAAAAAAA.js",
      "/atlas/horizon.svg.br",
      "/workspace.json",
      "/src/server.ts",
      "/api/agents",
      "/api/plugins",
      "/api/auth/get-session",
      "/api/secrets",
      "/api/companies/LOCAL/skills",
      "/api/companies/LOCAL/routines",
      "/atlas/twin.png",
    ]) {
      assert.equal((await get(path)).status, 404, path);
    }
  });
  await t.test("only static assets cache, negotiate compression and support video seeking", async () => {
    const html = await (await get("/LOCAL/workspace/home")).text();
    const cache = (response) => response.headers.get("cache-control");
    assert.equal(html.match(/rel="modulepreload"/g)?.length, 1, "The setup screen omits the main workspace");
    for (const name of [
      "inter/Inter-Regular",
      "inter/Inter-Medium",
      "inter/Inter-SemiBold",
      "rajdhani/Rajdhani-SemiBold",
    ]) {
      const font = await get("/fonts/" + name + "-latin-v1.woff2");
      assert.equal(font.headers.get("content-type"), "font/woff2");
      assert.match(cache(font), /immutable/);
      assert.equal(Buffer.from(await font.arrayBuffer()).toString("ascii", 0, 4), "wOF2");
    }
    for (const ext of ["js", "css"]) {
      const match = html.match(new RegExp('"/app\\.' + ext + '\\?v=([a-f0-9]{24})"'));
      assert.ok(match);
      const path = "/app." + ext;
      const read = async (enc, version = match[1]) =>
        fetch(origin + path + "?v=" + version, { headers: { "Accept-Encoding": enc } });
      const plain = await read("identity");
      const content = await plain.text();
      const etag = plain.headers.get("etag");
      assert.ok(etag.includes(match[1]));
      assert.equal(plain.headers.get("content-encoding"), null);
      assert.match(cache(plain), /immutable/);
      assert.equal(cache(await read("gzip", "stale")), "private, no-cache");
      assert.equal(cache(await get(path)), "private, no-cache");
      for (const [accept, result] of [
        ["gzip, br", "br"],
        ["br;q=0, gzip", "gzip"],
        ["br;q=0, gzip;q=0", null],
      ]) {
        const response = await read(accept);
        assert.equal(response.headers.get("content-encoding"), result);
        assert.equal(await response.text(), content);
        if (result) assert.ok(+response.headers.get("content-length") < Buffer.byteLength(content) / 2);
      }
      const cached = await fetch(origin + path, { headers: { "If-None-Match": etag } });
      assert.equal(cached.status, 304);
      const denied = await fetch(origin + path, {
        headers: { Origin: "https://example.invalid", "If-None-Match": etag },
      });
      assert.equal(denied.status, 403);
      assert.equal(cache(denied), "no-store");
    }
    // Compress only the HTTP representation. Keep the original font bytes
    // and validator so native and web clients render the same gauge labels.
    const fontPath = "/fonts/rajdhani/Rajdhani-SemiBold.ttf";
    const readFont = (encoding) => fetch(origin + fontPath, { headers: { "Accept-Encoding": encoding } });
    const font = await readFont("identity");
    assert.equal(font.status, 200);
    assert.equal(font.headers.get("content-type"), "font/ttf");
    assert.equal(font.headers.get("content-encoding"), null);
    const original = Buffer.from(await font.arrayBuffer());
    for (const coding of ["br", "gzip"]) {
      const encoded = await readFont(coding);
      assert.equal(encoded.headers.get("content-encoding"), coding);
      assert.equal(encoded.headers.get("etag"), font.headers.get("etag"));
      assert.equal(encoded.headers.get("vary"), "Accept-Encoding");
      assert.ok(+encoded.headers.get("content-length") < original.length / 2);
      assert.deepEqual(Buffer.from(await encoded.arrayBuffer()), original);
    }
    const video = "/atlas/home-twin-confident-breath-v1.webm";
    const source = Buffer.from(await (await get(video)).arrayBuffer());
    const range = (r) => fetch(origin + video, { headers: { Range: "bytes=" + r } });
    for (const [request, start, end] of [
      ["0-20", 0, 21],
      ["-18", source.length - 18, source.length],
      ["105-", 105, source.length],
    ]) {
      const response = await range(request);
      assert.equal(response.status, 206);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), source.subarray(start, end));
    }
    assert.equal((await range(source.length + "-")).status, 416);
    for (const url of ["/", "/index.html", "/api/companies", "/nope"])
      assert.equal(cache(await get(url)), "no-store");
  });
  await t.test("Twin range validators allow safe replay without mixing different video bytes", async () => {
    const tags = new Set();
    for (const pose of ["confident", "casual", "arms-crossed"]) {
      const path = "/atlas/home-twin-" + pose + "-breath-v1.webm";
      const full = await get(path);
      const bytes = Buffer.from(await full.arrayBuffer());
      const tag = '"' + createHash("sha256").update(bytes).digest("hex").slice(0, 24) + '"';
      assert.equal(full.headers.get("etag"), tag);
      assert.equal(full.headers.get("content-encoding"), null);
      assert.match(full.headers.get("cache-control"), /private, .*immutable/);
      tags.add(tag);
      const read = (headers) => fetch(origin + path, { headers });
      const partial = await read({ Range: "bytes=97-132", "If-Range": tag });
      assert.equal(partial.status, 206);
      assert.equal(partial.headers.get("etag"), tag);
      assert.equal(partial.headers.get("content-range"), "bytes 97-132/" + bytes.length);
      assert.deepEqual(Buffer.from(await partial.arrayBuffer()), bytes.subarray(97, 133));
      for (const stale of ['"old"', "W/" + tag, "Tue, 01 Jan 2002 00:00:00 GMT"]) {
        const fresh = await read({ Range: "bytes=97-132", "If-Range": stale });
        assert.equal(fresh.status, 200);
        assert.equal(fresh.headers.get("content-range"), null);
        assert.deepEqual(Buffer.from(await fresh.arrayBuffer()), bytes);
      }
      const unchanged = await read({ "If-None-Match": '"old", W/' + tag, Range: "bytes=0-" });
      assert.equal(unchanged.status, 304);
      assert.equal(unchanged.headers.get("etag"), tag);
    }
    assert.equal(tags.size, 3);
  });
  await t.test("setup checks origin, size and starter", async () => {
    for (const from of ["", "https://example.invalid"]) {
      assert.equal((await post(setup, starter, from)).status, 403);
    }
    assert.equal((await post(setup, { ...starter, name: " ".repeat(3000) })).status, 413);
    assert.equal((await post(setup, { ...starter, starter: "unknown" })).status, 400);
    assert.equal((await post(setup, { ...starter, name: "  " })).status, 400);
  });
  const created = await post(setup, starter);
  assert.equal(created.status, 201);
  const { companyId, issuePrefix } = await created.json();
  assert.equal(issuePrefix, "LOCAL");
  assert.equal((await post(setup, starter)).status, 409);
  await t.test("the active workspace preloads only the current, compressed application modules", async () => {
    const page = await get("/");
    assert.equal(page.headers.get("cache-control"), "no-store");
    const html = await page.text();
    const modules = Array.from(
      html.matchAll(/rel="modulepreload" href="(\/part-[A-Z0-9]{8}\.js)"/g),
      (m) => m[1],
    );
    assert.equal(new Set(modules).size, 2);
    const entry = await (await get("/app.js")).text();
    for (const path of modules) {
      assert.ok(entry.includes(path));
      const plain = await (await get(path)).text();
      for (const enc of ["br", "gzip"]) {
        const res = await fetch(origin + path, { headers: { "Accept-Encoding": enc } });
        assert.equal(res.headers.get("content-type"), "text/javascript");
        assert.ok(res.headers.get("cache-control").includes("immutable"));
        assert.equal(res.headers.get("content-encoding"), enc);
        assert.equal(await res.text(), plain);
      }
    }
  });
  const layouts = base + "home-layouts/" + companyId;
  const deadlines = base + "deadlines/" + companyId;
  await t.test("writes stay in the local workspace", async () => {
    for (const path of [layouts, deadlines]) {
      const wrong = path.replace(companyId, randomUUID());
      assert.equal((await get(wrong)).status, 404);
      assert.equal((await post(wrong, {})).status, 404);
    }
    assert.equal((await stat(join(home, ".atlas-local"))).mode & 0o777, 0o700);
    assert.equal((await stat(join(home, ".atlas-local", "workspace.json"))).mode & 0o777, 0o600);
  });
  await t.test("only supported widgets save and concurrent changes conflict", async () => {
    const state = await (await get(layouts)).json();
    assert.equal(state.revision, 1);
    assert.deepEqual(Object.keys(state).sort(), ["preferences", "revision"]);
    const update = { expectedRevision: 1, preferences: state.preferences };
    update.preferences.layout.hidden = ["unsupported"];
    assert.equal((await post(layouts, update)).status, 400);
    update.preferences.layout.hidden = ["clock"];
    const results = await Promise.all([post(layouts, update), post(layouts, update)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    for (const result of results) assert.equal((await result.json()).revision, 2);
  });
  const tasks = base + "todos/" + companyId;
  async function watch(path, stamp = "initial") {
    const reply = await fetch(origin + path, { headers: { "X-Atlas-Watch": stamp } });
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get("cache-control"), "no-store");
    return reply.json();
  }
  const emptyTasks = await watch(tasks);
  await t.test("read stamps track one store and expire after restarting", async () => {
    assert.deepEqual(emptyTasks.snapshot, await (await get(tasks)).json());
    const plan = base + "planner/" + companyId;
    const state = await watch(plan, emptyTasks.stamp);
    assert.deepEqual(state.snapshot, await (await get(plan)).json());
    assert.match(state.stamp, /^[a-f0-9]{64}$/);
    assert.deepEqual(await watch(plan, state.stamp), { stamp: state.stamp, unchanged: true });
    const views = [layouts, deadlines, base + "calendars/" + companyId];
    const stamps = new Map();
    for (const view of views) {
      const reading = await watch(view, state.stamp);
      assert.match(reading.stamp, /^[a-f0-9]{64}$/);
      assert.deepEqual(reading.snapshot, await (await get(view)).json());
      assert.deepEqual(await watch(view, reading.stamp), { stamp: reading.stamp, unchanged: true });
      stamps.set(view, reading);
    }
    assert.equal(new Set([...stamps.values()].map(({ stamp }) => stamp)).size, views.length);
    await stop();
    await start();
    for (const [view, reading] of stamps) {
      const reopened = await watch(view, reading.stamp);
      assert.notEqual(reopened.stamp, reading.stamp);
      assert.deepEqual(reopened.snapshot, reading.snapshot);
    }
    const restarted = await watch(plan, state.stamp);
    assert.notEqual(restarted.stamp, state.stamp);
    assert.deepEqual(restarted.snapshot, state.snapshot);
    Object.assign(emptyTasks, await watch(tasks));
    assert.deepEqual(await watch(tasks, emptyTasks.stamp), { stamp: emptyTasks.stamp, unchanged: true });
  });
  const first = {
    action: "create",
    id: randomUUID(),
    expectedRevision: 0,
    requestId: randomUUID(),
    title: "  Review tests  ",
    project: "Studio",
    dueDate: "2028-02-29",
  };
  await t.test("to-dos are workspace scoped and malformed data is rejected", async () => {
    const other = base + "todos/" + randomUUID();
    assert.equal((await get(other)).status, 404);
    assert.equal((await post(other, first)).status, 404);
    assert.equal((await post(tasks, first, "https://example.invalid")).status, 403);
    for (const fields of [
      { title: " " },
      { project: "a".repeat(49) },
      { dueDate: "2027-02-29" },
      { done: true },
      { title: "two\nlines" },
    ])
      assert.equal((await post(tasks, { ...first, ...fields })).status, 400);
    assert.deepEqual(await (await get(tasks)).json(), { revision: 0, items: [] });
  });
  await t.test("task retries, concurrent changes and project names are consistent", async () => {
    for (let n = 0; n < 2; n++) {
      const saved = await (await post(tasks, first)).json();
      assert.equal(saved.revision, 1);
      assert.equal(saved.items[0].title, "Review tests");
      assert.equal("audit" in saved, false);
    }
    const update = await watch(tasks, emptyTasks.stamp);
    assert.notEqual(update.stamp, emptyTasks.stamp);
    assert.equal(update.snapshot.items[0].title, "Review tests");
    assert.deepEqual(await watch(tasks, update.stamp), { stamp: update.stamp, unchanged: true });
    assert.equal((await post(tasks, { ...first, title: "Conflicting change" })).status, 409);
    const second = {
      ...first,
      title: "Release",
      project: "studio",
      id: randomUUID(),
      expectedRevision: 1,
      dueDate: null,
    };
    const writes = await Promise.all(
      [1, 2].map(() => post(tasks, { ...second, requestId: randomUUID(), id: randomUUID() })),
    );
    assert.deepEqual(writes.map((r) => r.status).sort(), [200, 409]);
    const state = await (await get(tasks)).json();
    assert.deepEqual(
      state.items.map((t) => t.project),
      ["Studio", "Studio"],
    );
    assert.equal((await stat(join(home, ".atlas-local", companyId, "todos.json"))).mode & 0o777, 0o600);
    const done = {
      id: first.id,
      action: "complete",
      expectedRevision: 2,
      requestId: randomUUID(),
      done: true,
    };
    assert.equal((await post(tasks, done)).status, 200);
    assert.equal((await post(tasks, done)).status, 200);
  });
  await t.test("tasks persist through restart, reopen, edit and delete", async () => {
    await stop();
    await start();
    const before = await (await get(tasks)).json();
    assert.equal(before.revision, 3);
    assert.ok(before.items.find((t) => t.id === first.id).completedAt);
    const send = async (expectedRevision, change) =>
      (
        await post(tasks, {
          requestId: randomUUID(),
          expectedRevision,
          id: first.id,
          ...change,
        })
      ).json();
    const reopened = await send(3, { action: "complete", done: false });
    assert.equal(reopened.items.find((t) => t.id === first.id).completedAt, null);
    const edited = await send(4, { action: "edit", title: "New title", project: "", dueDate: null });
    assert.equal(edited.items.find((t) => t.id === first.id).title, "New title");
    const removed = await send(5, { action: "remove" });
    assert.equal(removed.items.length, 1);
    assert.equal(removed.items[0].title, "Release");
    assert.equal(JSON.stringify(await (await get(layouts)).json()).includes("Release"), false);
  });
  const projectPath = base + "projects/" + companyId;
  const repoPath = base + "github/" + companyId;
  const project = {
    name: "Studio",
    repository: "example/studio",
    cover: null,
    color: "iris",
    release: "Beta",
    target: "2028-04-04",
    milestones: [
      { title: "Build", done: true },
      { title: "Test", done: false },
    ],
    links: [{ label: "Docs", url: "https://example.org/docs" }],
  };
  const save = {
    expectedRevision: 6,
    requestId: randomUUID(),
    previous: "Studio",
    action: "saveProject",
    project,
  };
  await t.test("project metadata is scoped, validated, and excluded from layout export", async () => {
    assert.equal((await post(projectPath + "other", save)).status, 404);
    assert.equal((await post(projectPath, save, "https://other.invalid")).status, 403);
    assert.equal((await post(repoPath, { repository: "name/foo/bar" })).status, 400);
    assert.equal((await post(repoPath + "other", { repository: "org/lib" })).status, 404);
    for (const bad of [
      { repository: "org/path?x=1" },
      { color: "other" },
      { target: "2026-02-29" },
      { cover: "data:image/svg+xml,..." },
      { links: [{ label: "X", url: "javascript:alert(1)" }] },
      { links: [{ label: "X", url: "https://user:pass@example.org" }] },
    ]) {
      assert.equal((await post(projectPath, { ...save, project: { ...project, ...bad } })).status, 400);
    }
    const result = await post(projectPath, save);
    assert.equal(result.status, 200);
    const projects = (await result.json()).projects;
    assert.match(projects[0].id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    const repoKeys = [createHash("sha256").update("github.com/example/studio").digest("hex")];
    assert.deepEqual(projects, [{ ...project, id: projects[0].id, repoKeys }]);
    assert.equal((await (await post(projectPath, save)).json()).revision, 7);
    assert.equal(JSON.stringify(await (await get(layouts)).json()).includes("example/studio"), false);
  });
  await t.test("renaming a project updates its tasks atomically and removal preserves them", async () => {
    const update = {
      ...save,
      requestId: randomUUID(),
      expectedRevision: 7,
      project: { ...project, name: "Studio Pro" },
    };
    assert.equal(
      (await post(projectPath, { ...update, previous: null, project: { ...project, name: "studio" } }))
        .status,
      409,
    );
    const changed = await (await post(projectPath, update)).json();
    assert.equal(changed.items[0].project, "Studio Pro");
    assert.equal(changed.projects[0].name, "Studio Pro");
    assert.equal((await post(projectPath, { ...update, requestId: randomUUID() })).status, 409);
    await stop();
    await start();
    assert.deepEqual(await (await get(tasks)).json(), changed);
    const removed = await (
      await post(projectPath, {
        action: "removeProject",
        previous: "Studio Pro",
        requestId: randomUUID(),
        expectedRevision: 8,
      })
    ).json();
    assert.deepEqual(removed.projects, []);
    assert.equal(removed.items[0].project, "");
    assert.equal(removed.items[0].title, "Release");
  });
  await t.test("recurrence creates one successor atomically and history cannot duplicate it", async () => {
    const create = {
      ...first,
      id: randomUUID(),
      requestId: randomUUID(),
      expectedRevision: 9,
      dueDate: "2096-01-31",
      repeat: { unit: "month", every: 1, day: 31 },
    };
    for (const repeat of [
      { unit: "day", every: 0 },
      { unit: "day", every: 1.5 },
      { unit: "week", every: 100, weekdays: [0] },
      { unit: "week", every: 1, weekdays: [] },
      { unit: "week", every: 1, weekdays: [2, 2] },
      { unit: "week", every: 1, weekdays: [7] },
      { unit: "month", every: 1, day: 4 },
    ]) {
      assert.equal((await post(tasks, { ...create, repeat })).status, 400);
    }
    assert.equal((await post(tasks, { ...create, dueDate: null })).status, 400);
    assert.equal((await post(tasks, create)).status, 200);
    const complete = {
      id: create.id,
      action: "complete",
      expectedRevision: 10,
      requestId: randomUUID(),
      done: true,
      timeZone: "Europe/Amsterdam",
    };
    assert.equal((await post(tasks, { ...complete, timeZone: "Invalid/Zone" })).status, 400);
    const writes = await Promise.all([post(tasks, complete), post(tasks, complete)]);
    const result = await writes[0].json();
    assert.deepEqual(await writes[1].json(), result);
    assert.equal(result.revision, 11);
    assert.equal(result.items.length, 3);
    const [next, old] = result.items;
    assert.ok(old.completedAt && !old.repeat);
    assert.notEqual(next.id, old.id);
    assert.equal(next.dueDate, "2096-02-29");
    assert.equal(next.project, old.project);
    assert.equal(next.title, old.title);
    assert.deepEqual(next.repeat, create.repeat);
    assert.equal(next.completedAt, null);
    assert.equal((await post(tasks, { ...complete, requestId: randomUUID() })).status, 409);
    await stop();
    await start();
    assert.deepEqual(await (await get(tasks)).json(), result);
    for (const [expectedRevision, done] of [
      [11, false],
      [12, true],
    ]) {
      const state = await (
        await post(tasks, { ...complete, requestId: randomUUID(), expectedRevision, done })
      ).json();
      assert.equal(state.items.length, 3);
      assert.deepEqual(state.items[0], next);
    }
    const stopRepeat = {
      ...create,
      action: "edit",
      requestId: randomUUID(),
      expectedRevision: 13,
      id: next.id,
      dueDate: next.dueDate,
      repeat: null,
    };
    assert.equal((await post(tasks, stopRepeat)).status, 200);
    const last = await (
      await post(tasks, { ...complete, id: next.id, requestId: randomUUID(), expectedRevision: 14 })
    ).json();
    assert.equal(last.items.length, 3);
    assert.ok(last.items[0].completedAt && !last.items[0].repeat);
  });
  const entry = {
    requestId: randomUUID(),
    expectedRevision: 0,
    action: "create",
    id: randomUUID(),
    title: "Example",
    dueDate: "2028-03-10",
  };
  await t.test("deadline commands validate dates and tolerate retries", async () => {
    assert.equal((await post(deadlines, { ...entry, dueDate: "2027-02-29" })).status, 400);
    for (let i = 0; i < 2; i++) {
      const result = await post(deadlines, entry);
      assert.equal(result.status, 200);
      const state = await result.json();
      assert.equal(state.revision, 1);
      assert.equal(state.items.length, 1);
      assert.equal(state.selectedId, entry.id);
      assert.equal("audit" in state, false);
    }
    assert.equal((await post(deadlines, { ...entry, title: "Other" })).status, 409);
  });
  await t.test("saved workspace survives restart and deadline removal", async () => {
    await stop();
    await start();
    assert.equal((await (await get("/api/companies")).json())[0].id, companyId);
    assert.deepEqual((await (await get(layouts)).json()).preferences.layout.hidden, ["clock"]);
    assert.equal((await (await get(deadlines)).json()).selectedId, entry.id);
    const remove = { action: "remove", id: entry.id, expectedRevision: 1, requestId: randomUUID() };
    const result = await post(deadlines, remove);
    assert.equal(result.status, 200);
    const state = await result.json();
    assert.equal(state.selectedId, null);
    assert.deepEqual(state.items, []);
    assert.equal("removed" in state, false);
  });
});
