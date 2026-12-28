// Opt-in old to new test. Supply the trusted previous distribution directory.
// Reuses one disposable home, origin and browser profile between both builds.
const { run, expect, assert } = require("./harness.cjs");
const { resolve, join } = require("node:path");
const { readFileSync, cpSync, renameSync, existsSync } = require("node:fs");
const { randomUUID: id, createHash } = require("node:crypto");
const previous = process.env.ATLAS_UPGRADE_FROM;
if (!previous) throw Error("Set ATLAS_UPGRADE_FROM to the trusted previous dist directory.");
const legacy = !existsSync(resolve(previous, "web/workspace.js"));
const digest = (source) => createHash("sha256").update(source).digest("hex");
const oldWeb = digest(readFileSync(resolve(previous, "web/app.js")));
const currentWeb = digest(readFileSync(resolve(__dirname, "../dist/web/app.js")));
assert.notEqual(oldWeb, currentWeb);
run(
  async ({
    p,
    visit,
    post,
    get,
    ep,
    ready,
    button,
    label,
    companyId,
    url,
    shot,
    restart,
    root,
    stop,
    start,
  }) => {
    const external = [];
    p.on("request", (r) => {
      if (/^https?:/.test(r.url()) && !r.url().startsWith(url + "/")) external.push("network attempted");
    });
    const profile = "atlas.studio.v1:" + companyId;
    const taskName = "Try the keyboard flow";
    const project = {
      name: "Orbit",
      release: "Early access",
      cover: null,
      target: null,
      repository: "",
      color: "mint",
      milestones: [],
      links: [],
      tracking: { method: "tasks", description: "A handmade dashboard" },
    };
    await post(ep("projects"), {
      action: "saveProject",
      requestId: id(),
      previous: null,
      project,
      expectedRevision: 0,
    });
    await post(ep("todos"), {
      action: "create",
      title: taskName,
      project: project.name,
      dueDate: null,
      id: id(),
      requestId: id(),
      expectedRevision: 1,
    });
    await post(ep("planner"), {
      requestId: id(),
      expectedRevision: 0,
      change: {
        action: "time",
        data: {
          id: id(),
          kind: "manual",
          at: new Date(Date.now() - 86400000).toISOString(),
          minutes: 35,
          project: "Orbit",
          title: "Port shortcut handling",
        },
      },
    });
    const { revision, preferences } = await get(ep("home-layouts"));
    // The single-bundle beta predates per-widget visual presets.
    preferences.layout.settings = legacy
      ? { clock: ["24"], projects: ["list"], note: ["large"], todos: ["open"] }
      : {
          todos: ["open", "meta:off", "accent:rose", "spacing:airy"],
          projects: ["list", "sort:za", "corner:square"],
          clock: ["24", "date:short"],
          calendar: ["agenda", "agenda:3"],
          twin: ["both", "sky:orbits"],
        };
    await post(ep("home-layouts"), { expectedRevision: revision, preferences });
    const snapshot = await get(ep("home-layouts"));
    const before = await get(ep("todos"));
    const tasks = p.getByRole("checkbox", { name: new RegExp(taskName) });
    await visit("/");
    await expect(tasks).toBeVisible();
    assert.equal(digest(Buffer.from(await (await fetch(url + "/app.js")).arrayBuffer())), oldWeb);
    await p.locator(".wu-panel textarea").fill("Old device note");
    await p.getByRole("link", { name: "Settings", exact: true }).click();
    if (!legacy) await p.getByRole("radio", { name: "Ion", exact: true }).check();
    await p.getByRole("combobox", { name: "Text size", exact: true }).selectOption("large");
    await button("Back up here").click();
    await label("Backup name").fill("Before upgrade");
    await button("Create recovery point").click();
    await p.getByText("Recovery point saved and checked.").waitFor();
    await button("Export").click();
    const pass = id();
    await label("Backup password").fill(pass);
    await label("Confirm password").fill(pass);
    const [backup] = await Promise.all([
      p.waitForEvent("download"),
      button("Download encrypted file").click(),
    ]);
    const bytes = readFileSync(await backup.path());
    assert(!bytes.includes(taskName));
    const readPrefs = () => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), profile);
    const oldPrefs = await readPrefs();
    await restart();
    // A real pre-release document is still alive at the same origin. Even a
    // valid current revision cannot make an old, lossy write safe.
    for (const [path, body] of [
      [ep("home-layouts"), { expectedRevision: snapshot.revision, preferences: snapshot.preferences }],
      [
        ep("todos"),
        {
          action: "create",
          title: "Stale edit",
          project: "",
          id: id(),
          dueDate: null,
          expectedRevision: before.revision,
          requestId: id(),
        },
      ],
    ]) {
      const result = await p.evaluate(
        async ({ path, body }) => {
          const r = await fetch(path, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
          return [r.status, (await r.json()).error];
        },
        { path, body },
      );
      assert.equal(result[0], 412);
      assert.match(result[1], /reload/i);
    }
    const proof = (await get(ep("storage"))).upgrade;
    assert.equal(proof.status, "verified");
    assert.equal((await get(ep("todos"))).revision, before.revision);
    console.log("Blocked stale task and layout submissions. Upgrade copy verified.", proof.files, "files.");
    // Leave the previous browser cache in place. The normal navigation must
    // revalidate and upgrade. No clearing of local storage or browser data.
    await p.reload();
    await ready();
    await expect(p.getByRole("radio", { name: "Ion", exact: true })).toBeChecked();
    await expect(p.getByRole("combobox", { name: "Text size", exact: true })).toHaveValue("large");
    await expect(button("Configure with AI")).toBeVisible();
    assert.equal(digest(Buffer.from(await (await fetch(url + "/app.js")).arrayBuffer())), currentWeb);
    const afterPrefs = await readPrefs();
    for (const field of Object.keys(oldPrefs)) assert.deepEqual(afterPrefs[field], oldPrefs[field]);
    assert.deepEqual(await get(ep("home-layouts")), snapshot);
    const fresh = await get(ep("todos"));
    assert.equal(fresh.items[0].id, before.items[0].id);
    assert.equal(fresh.projects[0].tracking.description, project.tracking.description);
    assert.equal((await get(ep("planner"))).time[0].data.minutes, 35);
    await button("Verify").click();
    await p.getByText(/File checksums match/).waitFor();
    await visit("/");
    await expect(p.locator(".wu-panel textarea")).toHaveValue("Old device note");
    await shot("preserved-ion");
    await tasks.click();
    await expect(tasks).toHaveCount(0);
    assert.equal(await p.getByRole("dialog").count(), 0);
    await expect.poll(async () => !!(await get(ep("todos"))).items[0].completedAt).toBe(true);
    await visit("/#projects/Orbit");
    await button("Release log").click();
    await button("Record release").click();
    await button("Save release").click();
    await p.getByText(/Nothing was published/).waitFor();
    await restart();
    await p.reload();
    await ready();
    const upgraded = await get(ep("todos"));
    assert.equal(upgraded.releases[0].recorded.percent, 100);
    assert.equal(upgraded.releases[0].projectId, upgraded.projects[0].id);
    await visit("/#settings");
    await button("Import").click();
    await label("Backup file").setInputFiles({
      name: backup.suggestedFilename(),
      mimeType: "application/octet-stream",
      buffer: bytes,
    });
    await label("Backup password").fill(pass);
    await button("Check file").click();
    await p.getByRole("dialog").getByRole("checkbox").check();
    await Promise.all([p.waitForEvent("load"), button("Restore workspace").click()]);
    await ready();
    await restart();
    await p.reload();
    await ready();
    const copy = (await get("/api/companies"))[0].id;
    assert.notEqual(copy, companyId);
    const current = (name) => ep(name).replace(companyId, copy);
    assert.equal((await get(current("todos"))).items[0].completedAt, null);
    assert.equal((await get(current("planner"))).time[0].data.minutes, 35);
    assert.deepEqual((await get(current("home-layouts"))).preferences, snapshot.preferences);
    await expect(p.getByRole("radio", { name: "Ion", exact: true })).toBeChecked();
    await visit("/");
    await expect(p.locator(".wu-panel textarea")).toHaveValue("Old device note");
    await expect(tasks).toBeVisible();
    // Never open the upgraded data with the old app. Use a copy of the
    // checked raw files only. This harness owns both temporary directories.
    await p.goto("about:blank");
    await stop();
    const upgradedFolder = root + "-upgraded";
    renameSync(root, upgradedFolder);
    const saved = join(upgradedFolder, "upgrade-saves", proof.version, "profile");
    cpSync(saved, root, { recursive: true });
    await start(resolve(previous, "server.mjs"));
    assert.equal((await get("/api/companies"))[0].id, companyId);
    assert.deepEqual(await get(ep("todos")), before);
    assert.deepEqual(await get(ep("home-layouts")), snapshot);
    assert.equal((await get(ep("planner"))).time[0].data.minutes, 35);
    await stop();
    renameSync(root, root + "-previous");
    renameSync(upgradedFolder, root);
    await start();
    assert.equal((await get("/api/companies"))[0].id, copy);
    assert.equal((await get(current("storage"))).upgrade.status, "verified");
    console.log(
      "Rollback reopened a separate copy on the original build. Newer edits retained.",
      legacy ? "Single bundle." : "Split bundle.",
    );
    assert.deepEqual(external, []);
    console.log(
      "Prior build upgraded on its existing origin. Preferences, customized widgets, local notes, time, task edits, release history, local point and older encrypted export verified with repeated restarts.",
    );
  },
  { initialServer: resolve(previous, "server.mjs"), starter: "full" },
);
