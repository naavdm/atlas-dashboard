const { run, assert, expect } = require("./harness.cjs");
const { randomUUID: uuid } = require("node:crypto");

run(async ({ p, visit, url, button, label, post, get, ep, companyId, shot, ready, restart }) => {
  if (process.env.ATLAS_QA_NO_WEB_LOCKS === "1")
    await p.context().addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }));
  const writes = [];
  const path = ep("planner");
  const ledger = () => get(path);
  const write = async (change) =>
    post(path, { expectedRevision: (await ledger()).revision, requestId: uuid(), change });
  const watch = (r) => {
    if (r.method() === "POST" && r.url().includes(path)) writes.push(r.postDataJSON());
  };
  p.on("request", watch);
  const modal = p.getByRole("dialog");
  const row = (title) => p.locator("button.st-row").filter({ hasText: title });
  const closed = () => modal.waitFor({ state: "detached" });
  const receipt = "atlas.last-focus:" + companyId;
  const timer = "atlas.elapsed:" + companyId;
  const stored = (key) => p.evaluate((k) => localStorage.getItem(k), key);
  const expire = (token = uuid()) =>
    p.evaluate(
      ([workspace, id]) => {
        const key = "atlas.focus:atlas.home.layout.v1:" + workspace;
        const s = id
          ? { id, remaining: 1500000, duration: 25, blocks: [] }
          : JSON.parse(localStorage.getItem(key));
        localStorage.setItem(key, JSON.stringify({ ...s, until: Date.now() - 1 }));
        window.dispatchEvent(new Event("atlas:focus"));
        return s.id;
      },
      [companyId, token],
    );
  const acknowledged = (token) => expect.poll(() => stored(receipt)).toBe(token);
  const reload = async () => {
    await p.reload();
    await ready();
  };

  // A deliberate deletion must stay deleted, even with a missing local receipt.
  await visit("/#time");
  await button("Start").click();
  const first = await expire(null);
  await acknowledged(first);
  await row("Focus session").click();
  await button("Delete").click();
  await button("Confirm delete").click();
  await closed();
  await p.evaluate((key) => {
    window.dispatchEvent(new Event("atlas:focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    localStorage.removeItem(key);
  }, receipt);
  await restart();
  await reload();
  await acknowledged(first);
  assert.deepEqual(
    writes.map((r) => r.change.action),
    ["time", "remove"],
  );
  assert.deepEqual((await ledger()).time, []);

  // The focus completion must not invalidate an independent draft in this tab.
  await button("Log time").click();
  await modal.getByLabel("Activity").fill("Independent work");
  await acknowledged(await expire());
  await button("Save entry").click();
  await closed();
  const manual = (await ledger()).time.find((r) => r.data.title === "Independent work").data;
  assert.equal(manual.kind, "manual");

  // A conflicting edit to this same record must be detected.
  await row("Independent work").click();
  await modal.getByLabel("Activity").fill("Local changes");
  await write({ action: "time", data: { ...manual, title: "Changed elsewhere" } });
  await button("Save entry").click();
  await expect(modal).toContainText("This entry changed or was removed");
  await expect(modal.getByLabel("Activity")).toHaveValue("Local changes");
  await expect(button("Delete")).toHaveCount(0);
  assert.equal((await ledger()).time.find((r) => r.data.id === manual.id).data.title, "Changed elsewhere");
  await p.keyboard.press("Escape");
  await closed();

  // An unrelated planner commit at the server triggers one safe rebase.
  const second = await write({ action: "time", data: { ...manual, id: uuid(), title: "Outside change" } });
  const rebase = await expire();
  await acknowledged(rebase);
  const attempts = (id) => writes.filter((r) => r.change.data?.id === id);
  assert.deepEqual(
    attempts(rebase).map((r) => r.expectedRevision),
    [second.revision - 1, second.revision],
  );
  assert(attempts(rebase).every((r) => r.change.createOnly === true));
  assert.equal((await ledger()).time.filter((r) => r.data.id === rebase).length, 1);

  // Two consecutive conflicts stop after one rebase and leave a manual retry.
  const contention = uuid();
  const moveVersion = async (route) => {
    const request = route.request();
    if (request.method() === "POST" && request.postDataJSON().change.data?.id === contention) {
      await write({ action: "time", data: { ...manual, id: uuid(), title: "Contending write" } });
    }
    return route.continue();
  };
  await p.route("**" + path, moveVersion);
  await expire(contention);
  await expect.poll(() => attempts(contention).length).toBe(2);
  await expect(p.getByText(/Couldn’t log focus time/)).toBeVisible();
  await expect(button("Retry")).toBeEnabled();
  await p.unroute("**" + path, moveVersion);
  await button("Retry").click();
  await acknowledged(contention);
  assert.equal(attempts(contention).length, 3);

  // A deletion on another device is never retried, even with a stale cache.
  const removed = uuid();
  await write({ action: "time", data: { ...manual, id: removed, kind: "focus" } });
  await write({ action: "remove", collection: "time", id: removed });
  await acknowledged(await expire(removed));
  assert(attempts(removed).length <= 1);
  assert(!(await ledger()).time.some((r) => r.data.id === removed));

  // If the server is unreachable, keep the exact request for an explicit retry.
  const offline = uuid();
  const outage = async (r) =>
    r.request().method() === "POST"
      ? r.fulfill({ status: 503, json: { error: "Offline test" } })
      : r.continue();
  await p.route("**" + path, outage);
  await expire(offline);
  await expect(p.getByText(/Couldn’t log focus time/)).toBeVisible();
  await p.unroute("**" + path, outage);
  await button("Start again").click();
  await expect(p.getByText(/Wait for logging or retry/)).toBeVisible();
  await button("Reset timer").click();
  await label("Session length").selectOption("45");
  await expect(label("Session length")).toHaveValue("25");
  await expect(button("Start again")).toBeVisible();
  await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(p.getByText(/Couldn’t log focus time/)).toBeVisible();
  assert.equal(attempts(offline).length, 1);
  await button("Retry").click();
  await acknowledged(offline);
  assert.deepEqual(attempts(offline)[0], attempts(offline)[1]);
  assert.equal((await ledger()).time.filter((r) => r.data.id === offline).length, 1);
  await button("Reset timer").click();
  await expect(button("Start")).toBeVisible();
  await p.route("**" + path, outage);
  const skipped = await expire();
  await expect(button("Retry")).toBeVisible();
  await button("Reset timer").click();
  await expect(button("Start again")).toBeVisible();
  const auto = p.getByRole("checkbox", { name: "Save completed focus sessions" });
  await auto.uncheck();
  await acknowledged(skipped);
  await button("Reset timer").click();
  await expect(button("Start")).toBeVisible();
  await p.unroute("**" + path, outage);
  await auto.check();
  assert.equal(attempts(skipped).length, 1);
  assert(!(await ledger()).time.some((r) => r.data.id === skipped));

  // Hold a successful save response while a second tab tries to resume.
  await button("Start stopwatch").click();
  await modal.getByLabel("Activity").fill("Test timer");
  await modal.getByRole("button", { name: "Start", exact: true }).click();
  const b = await p.context().newPage();
  b.on("request", watch);
  b.setDefaultTimeout(12500);
  const secondButton = (name) => b.getByRole("button", { name, exact: true });
  await b.goto(url + "/#time");
  await secondButton("Pause tracking").waitFor();
  await button("Finish").click();
  await secondButton("Resume tracking").waitFor();
  const paused = JSON.parse(await stored(timer));
  let release, persisted;
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  const hold = async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    const response = await r.fetch();
    persisted = response.status();
    await wait;
    await r.fulfill({ response });
  };
  await p.route("**" + path, hold);
  await button("Log tracked time").click();
  const supportsLocks = await p.evaluate(() => !!navigator.locks);
  try {
    await expect.poll(() => persisted).toBe(200);
    await secondButton("Resume tracking").click();
    if (supportsLocks) {
      await expect(b.getByText("Another tab is saving the stopwatch. Wait for it to finish.")).toBeVisible();
      assert.equal(JSON.parse(await stored(timer)).revision, paused.revision);
    } else {
      await secondButton("Pause tracking").waitFor();
    }
  } finally {
    release();
  }
  if (supportsLocks) {
    await secondButton("Start stopwatch").waitFor();
    assert.equal(await stored(timer), null);
    await expect(b.locator("button.st-row").filter({ hasText: "Test timer" })).toHaveCount(1);
  } else {
    await button("Pause tracking").waitFor();
    assert.notEqual(await stored(timer), null);
  }
  await p.unroute("**" + path, hold);
  assert.equal(attempts(paused.id).length, 1);
  await b.close();

  // Legacy browser with a retained local session after an uncertain save.
  // Show the existing entry and require confirmation before changing it.
  await write({
    action: "time",
    data: {
      ...(await ledger()).time.find((r) => r.data.id === paused.id).data,
      title: "Edited elsewhere",
      category: "Research",
    },
  });
  const restore = async (s) => {
    await p.evaluate(([key, session]) => localStorage.setItem(key, JSON.stringify(session)), [timer, s]);
    await reload();
    await button("Finish").click();
  };
  await restore(paused);
  await expect(modal).toContainText("This time is already logged");
  await label("Minutes to log").fill("6");
  await shot("review-stopwatch");
  await button("Update logged time").click();
  assert.equal(attempts(paused.id).length, 1);
  await expect(modal).toBeVisible();
  await modal.getByRole("checkbox").check();
  await button("Update logged time").click();
  await closed();
  assert.equal(await stored(timer), null);
  const updated = (await ledger()).time.filter((r) => r.data.id === paused.id);
  assert.equal(updated.length, 1);
  assert.equal(updated[0].data.title, "Edited elsewhere");
  assert.equal(updated[0].data.category, "Research");
  assert.equal(updated[0].data.minutes, 6);
  assert.equal(updated[0].data.blocks, undefined);

  // Interrupted legacy timers without usable intervals retain exact duration.
  const legacy = { ...paused, id: uuid(), revision: uuid(), blocks: undefined, elapsed: 4321 };
  await restore(legacy);
  await button("Log tracked time").click();
  await closed();
  await row("Test timer").click();
  await button("Delete").click();
  await button("Confirm delete").click();
  await closed();
  await restore(legacy);
  await button("Restore time").click();
  await expect(modal).toBeVisible();
  assert(!(await ledger()).time.some((r) => r.data.id === legacy.id));
  await modal.getByRole("checkbox").check();
  await button("Restore time").click();
  await closed();

  // Even an inconsistent saved timer must never overwrite a manual entry.
  await restore({ ...legacy, id: manual.id });
  await expect(modal).toContainText("Another entry uses this ID");
  await button("Keep timer").click();
  await closed();
  assert.equal(JSON.parse(await stored(timer)).id, manual.id);
  await button("Finish").click();
  await button("Delete").click();
  await button("Confirm delete").click();
  await closed();
  await restart();
  await reload();
  const final = (await ledger()).time;
  assert.equal(final.find((r) => r.data.id === legacy.id).data.durationMs, 4321);
  assert.equal(final.find((r) => r.data.id === paused.id).data.minutes, 6);
  assert.equal(final.find((r) => r.data.id === manual.id).data.kind, "manual");
  assert(!final.some((r) => r.data.id === first || r.data.id === removed));
  assert.equal(await stored(timer), null);

  // Follow the saved project identity while editing, even if a different
  // project reuses the visible name before the next save.
  const project = {
    color: "mint",
    cover: null,
    target: null,
    release: "",
    repository: "",
    links: [],
    milestones: [],
  };
  const updateProject = async (previous, name) =>
    post(ep("projects"), {
      expectedRevision: (await get(ep("todos"))).revision,
      requestId: uuid(),
      previous,
      ...(name ? { action: "saveProject", project: { ...project, name } } : { action: "removeProject" }),
    });
  await updateProject(null, "Comet");
  await reload();
  const chooseProject = modal.getByRole("combobox", { name: "Project", exact: true });
  await button("Log time").click();
  await modal.getByLabel("Activity").fill("Project review");
  await chooseProject.selectOption("Comet");
  await updateProject("Comet", "Meteor");
  await button("Save entry").click();
  await expect(chooseProject).toHaveValue("Meteor");
  await button("Save entry").click();
  await closed();
  await row("Project review").click();
  await modal.getByLabel("Activity").fill("Project planning");
  await updateProject("Meteor", "Orbit");
  await button("Save entry").click();
  await expect(chooseProject).toHaveValue("Orbit");
  await modal.getByLabel("Category").fill("Planning");
  await button("Save entry").click();
  await closed();
  assert.equal((await ledger()).time.find((r) => r.data.title === "Project planning").data.project, "Orbit");
  await button("Log time").click();
  await modal.getByLabel("Activity").fill("Historical work");
  await chooseProject.selectOption("Orbit");
  await updateProject("Orbit", null);
  await updateProject(null, "Orbit");
  await button("Save entry").click();
  await expect(chooseProject).toHaveValue("");
  await expect(modal).toContainText("The project was removed");
  await button("Save entry").click();
  await closed();
  assert.equal((await ledger()).time.find((r) => r.data.title === "Historical work").data.project, "");
  console.log(
    "Focus receipts, explicit deletion, stale drafts, conflict checks, cross-tab stopwatch and recovery passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
