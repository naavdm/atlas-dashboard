const { run, expect, assert } = require("./harness.cjs");
const { readFileSync } = require("node:fs");
run(async ({ p, post, get, ep, companyId, visit, button, label, ready, shot, restart }) => {
  const data = await post(ep("projects"), {
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    previous: null,
    action: "saveProject",
    project: {
      name: "Harbour",
      repository: "",
      cover: null,
      color: "ocean",
      release: "Beta",
      target: null,
      milestones: [
        { title: "Build the editor", done: true },
        { title: "Try offline edits", done: false },
        { title: "Ship beta", done: false },
      ],
      links: [],
    },
  });
  const project = data.projects[0].id;
  const api = ep("assistant");
  const save = async (command) =>
    post(api, { command, revision: (await get(api)).revision, id: crypto.randomUUID() });
  // Use the real tracker rendering for this fictional project. Verify that
  // its original PNG bytes still match after restoring and restarting.
  await visit("/#projects/Harbour");
  await expect(p.getByText("Harbour", { exact: true }).first()).toBeVisible();
  const shotBytes = await p.screenshot({ clip: { x: 60, y: 56, width: 840, height: 800 } });
  const content = "data:image/png;base64," + shotBytes.toString("base64");
  await p.goto("about:blank");
  await save({
    type: "settings",
    value: { ...(await get(api)).settings, profile: "Keep this on the first device" },
  });
  await save({ type: "visual", kind: "image", title: "Original screen", content, project });
  const s = await save({ type: "visual", kind: "plan", title: "Release plan", content: "", project });
  await save({
    type: "remember",
    kind: "decision",
    text: "Test offline editing before shipping the beta",
    project,
    frame: {
      asset: s.visuals[0].id,
      compare: s.visuals[1].id,
      x: 28,
      y: 29,
      zoom: 2,
      marks: [{ label: "Progress", x: 34, y: 18 }],
    },
  });
  await save({ type: "remember", kind: "note", text: "Personal reminder", project: "" });
  const pass = "Test history only",
    otherPass = "Temporary workspace";
  const restores = [],
    secrets = [];
  p.on("request", (r) => {
    if (r.method() !== "POST") return;
    if (r.postData()?.includes(pass) || r.postData()?.includes(otherPass)) secrets.push(r.method());
    if (r.url().endsWith("/history/restore")) restores.push(r.postDataJSON());
  });
  const panel = p.locator(".aa-backup");
  const open = async () => {
    await button("Atlas assistant").click();
    if (!(await panel.count())) await button("Voice and privacy").click();
    await panel.locator("summary").first().click();
  };
  await p.addInitScript({ path: require.resolve("axe-core") });
  await visit("/#projects/Harbour");
  await open();
  const screen = async (w, h, name) => {
    await p.setViewportSize({ width: w, height: h });
    await panel.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await expect
      .poll(() =>
        panel.evaluate((el) =>
          [el, el.closest(".aa-scroll")].every((e) => e.scrollWidth <= e.clientWidth + 1),
        ),
      )
      .toBe(true);
    await shot(name);
    assert.deepEqual(
      (await require("./audit.cjs").check(p)).filter((q) => ["serious", "critical"].includes(q.impact)),
      [],
    );
  };
  await label("History password").fill(pass);
  await p.keyboard.press("Escape");
  await open();
  await expect(label("History password")).toHaveValue("");
  await label("History password").fill(pass);
  await label("Repeat history password").fill("Mismatch");
  await expect(button("Download encrypted history")).toBeDisabled();
  await label("Repeat history password").fill(pass);
  const dl = p.waitForEvent("download");
  await button("Download encrypted history").click();
  const history = await dl,
    encrypted = readFileSync(await history.path());
  assert(history.suggestedFilename().endsWith(".atlas-history"));
  assert(
    !encrypted.includes("Personal reminder") && !encrypted.includes(project) && !encrypted.includes(content),
  );
  await expect(label("History password")).toHaveValue("");
  await button("Close assistant").click();
  await p.getByRole("link", { name: "Settings", exact: true }).click();
  await button("Export").click();
  await label("Backup password").fill(otherPass);
  await label("Confirm password").fill(otherPass);
  const workspace = p.waitForEvent("download");
  await button("Download encrypted file").click();
  const backup = await workspace,
    buffer = readFileSync(await backup.path());
  await button("Import").click();
  await label("Backup file").setInputFiles({
    name: backup.suggestedFilename(),
    mimeType: "application/octet-stream",
    buffer,
  });
  await label("Backup password").fill(otherPass);
  await button("Check file").click();
  await p.getByText(/0 tasks · 1 projects?/).waitFor();
  await p.getByRole("dialog").getByRole("checkbox").check();
  await Promise.all([p.waitForEvent("load"), button("Restore workspace").click()]);
  await ready();
  const next = (await get("/api/companies"))[0].id;
  assert.notEqual(next, companyId);
  const target = api.replace(companyId, next);
  const empty = await get(target);
  assert(!empty.lines.length && !empty.visuals.length && !empty.settings.profile);
  assert.equal(empty.brief.projects[0].key, project);
  await visit("/#projects/Harbour");
  await open();
  await button("Open a backup").click();
  const pick = () =>
    label("Encrypted history file").setInputFiles({
      name: history.suggestedFilename(),
      mimeType: "application/octet-stream",
      buffer: encrypted,
    });
  await pick();
  await label("History password").fill("Wrong passphrase");
  await button("Check file and review").click();
  await expect(panel.getByRole("alert")).toContainText("password");
  await label("History password").fill(pass);
  await button("Check file and review").click();
  await expect(panel).toContainText("Verified file");
  await expect(panel).toContainText("Destination");
  await expect(panel).toContainText(next.slice(0, 8));
  await expect(panel).toContainText("1 decision");
  await expect(panel).not.toContainText("1 images");
  assert.equal(restores.length, 0);
  assert.equal((await get(target)).lines.length, 0);
  await expect(panel.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await panel.getByLabel("Harbour", { exact: true }).check();
  const restore = button("Restore selected history");
  await expect(restore).toBeDisabled();
  await panel.getByLabel(/I trust this file/).check();
  await expect(restore).toBeEnabled();
  for (const [w, h, n] of [
    [1440, 940, "desktop"],
    [390, 844, "portrait"],
    [320, 640, "small"],
    [844, 390, "landscape"],
  ])
    await screen(w, h, "recovery-" + n);
  // Delay the snapshot refresh so the saving and saved states are tested independently.
  // Hold delivery of real replies in the page. A duplicate snapshot may be
  // cancelled by the app and must not be resumed by the test.
  await p.evaluate((target) => {
    const original = window.fetch;
    let unlock;
    const gate = new Promise((resolve) => (unlock = resolve));
    window.releaseSnapshots = () => {
      window.fetch = original;
      unlock();
    };
    window.fetch = async (...args) => {
      const response = await original.apply(window, args);
      if (new URL(response.url).pathname === target && (args[1]?.method || "GET") === "GET") {
        window.snapshotWaiting = true;
        await gate;
      }
      return response;
    };
  }, target);
  await restore.click();
  await p.waitForFunction(() => window.snapshotWaiting === true);
  await expect(panel.getByRole("status")).toContainText("Restored to this workspace");
  await expect(panel.getByRole("status")).toHaveCount(1);
  await p.evaluate(() => window.releaseSnapshots());
  assert.equal(restores.length, 1);
  assert(!JSON.stringify(restores).includes("Personal reminder"));
  assert.deepEqual(secrets, []);
  await button("Open a backup").click();
  await pick();
  await label("History password").fill(pass);
  await button("Check file and review").click();
  await expect(panel.getByLabel(/Harbour/)).toBeDisabled();
  await expect(panel.getByLabel("Personal conversation", { exact: true })).toBeEnabled();
  await p.goto("about:blank");
  await restart();
  const restored = await get(target);
  assert.equal(restored.visuals.length, 2);
  assert.equal(restored.lines.length, 3);
  assert.deepEqual(restored.settings, empty.settings);
  assert.equal(restored.usage.calls, 0);
  assert.equal(restored.usage.turns, 0);
  const decision = restored.lines.find((l) => l.kind === "decision");
  assert.equal(decision.frame.marks[0].label, "Progress");
  assert.equal((await get(target + "/image/" + decision.frame.asset)).data, content);
  await p.setViewportSize({ width: 1440, height: 940 });
  await visit("/#projects/Harbour");
  await button("Atlas assistant").click();
  await button("History and decisions").click();
  await button("Reopen decision view").click();
  await expect(p.locator(".aa-visual output")).toHaveText("200%");
  await expect(p.getByAltText("Original screen")).toBeVisible();
  await expect(label("Compare with")).toHaveValue(decision.frame.compare);
  await shot("recovered-view");
  console.log(
    "Workspace export/import, private file, selection, no submitted passwords, four layouts, empty destination, restart, original image and decision view verified.",
  );
});
