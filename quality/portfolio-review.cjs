// Synthetic projects and reports in a disposable, offline workspace.
const { run, save, expect, assert } = require("./harness.cjs");
const { desktopSizes } = require("./review-screens.cjs");
const { randomUUID: id } = require("node:crypto");
const { writeFileSync } = require("node:fs");
const { check } = require("./audit.cjs");

run(async ({ p, visit, button, label, shot, root, companyId, get, ep, stop, start, restart }) => {
  await p.context().addInitScript({ path: require.resolve("axe-core") });
  const now = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });
  const day = (n) => new Date(Date.parse(now) + n * 86400000).toISOString().slice(0, 10);
  const at = (n) => day(n) + "T10:00:00.000Z";
  const todos = await get(ep("todos"));
  Object.assign(todos, { audit: [], version: 1, items: [], projects: [], history: [], reports: [] });
  function project(name, values, target, extra = {}, tracking = {}) {
    const manual = values.at(-1)[1];
    todos.projects.push({
      name,
      id: id(),
      color: "mint",
      cover: null,
      repository: "",
      links: [],
      milestones: [],
      target: target === null ? null : day(target),
      release: "",
      ...extra,
      tracking: { method: "manual", manual, ...tracking },
    });
    for (const [n, percent] of values)
      todos.history.unshift({ name, percent, basis: "Manual estimate", at: at(n) });
  }
  project(
    "Orbit",
    [
      [-10, 38],
      [-6, 46],
      [-4, 62],
      [-3, 68],
      [-2, 72],
      [-1, 80],
    ],
    4,
    { release: "Desktop beta", milestones: [{ title: "Sign the Windows build", date: day(2), done: false }] },
  );
  project(
    "Component library",
    [
      [-14, 65],
      [-4, 70],
    ],
    11,
  );
  project(
    "Developer portal",
    [
      [-12, 41],
      [-3, 46],
    ],
    5,
    {},
    { depends: ["Component library"] },
  );
  project(
    "Search index",
    [
      [-15, 82],
      [-4, 72],
      [-1, 68],
    ],
    13,
  );
  project("Relay API", [[-18, 53]], null);
  project("Billing service", [[-3, 34]], 20, {}, { blockers: "Waiting for a sandbox account" });
  project(
    "Offline sync",
    [
      [-8, 10],
      [-3, 27],
    ],
    16,
  );
  project("Older release", [[-20, 48]], -9, { archived: true });
  function task(project, title, n) {
    todos.items.push({ id: id(), project, title, createdAt: at(-9), completedAt: null, dueDate: day(n) });
  }
  task("Orbit", "Verify the installer on Linux", -2);
  task("Orbit", "Write upgrade notes", 8);
  task("Offline sync", "Test the recovery flow", 1);
  task("Search index", "Profile large workspaces", 12);
  todos.reports.push({
    project: "Orbit",
    agent: "Build assistant",
    observedAt: at(-1),
    summary: "Installer tests passed",
    evidence: ["Build log"],
    blockers: [],
    percent: 90,
    approved: null,
    reviewedAt: null,
    state: "pending",
    id: id(),
  });
  await stop();
  writeFileSync(root + "/" + companyId + "/todos.json", JSON.stringify(todos));
  await start();
  await visit("/#projects");
  const bar = p.locator(".prv-filters");
  const filter = (name) => bar.getByRole("button", { name: new RegExp("^" + name + "\\b") });
  const detail = p.locator(".prv-detail"),
    list = p.locator(".prv-list");
  await expect(filter("All")).toContainText("7");
  await expect(filter("Due soon")).toContainText("3");
  await expect(filter("Blocked")).toContainText("2");
  await expect(filter("Quiet")).toContainText("1");
  await expect(filter("Gaining")).toContainText("4");
  await expect(filter("Slipping")).toContainText("1");
  await expect(filter("Reports")).toContainText("1");
  await expect(filter("Overdue")).toContainText("1");
  await p.evaluate(() => document.fonts.ready);
  const elapsed = await button("Review").evaluate(async (el) => {
    const start = performance.now();
    el.click();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return performance.now() - start;
  });
  await expect(detail).toContainText("Verify the installer on Linux");
  await expect(detail).toContainText("+42 pts");
  await expect(detail).toContainText("80%");
  const sizes = {};
  for (const [width, height] of desktopSizes) {
    await p.setViewportSize({ width, height });
    await p.evaluate(() => document.fonts.ready);
    sizes[width] = await p.evaluate(() => ({
      overflow: Array.from(
        document.querySelectorAll(
          ".prv-filters,.prv-filters button,.prv-detail,.prv-action,.prv-layout,.prv-queue,.project-toolbar,.project-toolbar button,.prv-list",
        ),
      )
        .filter((el) => el.scrollWidth > el.clientWidth + 2)
        .map((el) => el.className),
      width: document.querySelector(".prv-detail").clientWidth,
      height: document.querySelector(".prv-detail").clientHeight,
    }));
    save("sizes.json", { elapsed, sizes });
    if (width === 1850 || width === 2515 || width === 1366)
      await shot(width === 1850 ? "tv" : width === 1366 ? "laptop" : "monitor");
  }
  const audit = await check(p);
  save("audit.json", audit);
  assert.deepEqual(audit, []);
  for (const result of Object.values(sizes)) assert.deepEqual(result.overflow, []);
  await button("Show more · 2 remaining").click();
  await expect(detail).toContainText("Desktop beta");
  await button("Edit task").click();
  await expect(label("Task title")).toHaveValue("Verify the installer on Linux");
  await p.keyboard.press("Escape");
  await button("Weekly review").click();
  await expect(p.getByRole("dialog")).toContainText("Weekly review · Orbit");
  await p.keyboard.press("Escape");
  await filter("Reports").click();
  await button("Review reports").click();
  await expect(p.locator("#setting-project-reports")).toBeFocused();
  await expect(p.locator(".project-reports")).toContainText("Installer tests passed");
  await button("All projects").click();
  await filter("Blocked").click();
  await list.getByRole("button", { name: /Developer portal/ }).focus();
  await p.keyboard.press("Enter");
  await expect(detail).toContainText("falls after target");
  await shot("dependency");
  await button("Open prerequisite").click();
  await expect(p.getByRole("heading", { level: 1 })).toContainText("Component library");
  await button("All projects").click();
  await filter("Slipping").click();
  await expect(detail).toContainText("-14 pts");
  await button("View history").click();
  await expect(p.locator("#setting-project-progress")).toBeFocused();
  await button("All projects").click();
  await filter("Due soon").click();
  await list.getByRole("button", { name: /Orbit/ }).click();
  await button("Milestones").click();
  await expect(p.locator("#setting-project-steps")).toBeFocused();
  await button("All projects").click();
  await filter("Gaining").click();
  await expect(list.locator("button").first()).toContainText("Orbit");
  await label("Search projects").fill("Relay");
  await button("Review all matches").click();
  await expect(detail).toContainText("No recorded activity in 18 days");
  await label("Search projects").fill("");
  await expect(list.locator("button")).toHaveCount(7);
  await filter("Blocked").focus();
  await p.keyboard.press("Enter");
  await expect(list.locator("button")).toHaveCount(2);
  await button("Edit blocker").click();
  await expect(label("Project name")).toHaveValue("Billing service");
  await p.keyboard.press("Escape");
  await filter("All").click();
  assert.equal((await get(ep("todos"))).revision, todos.revision);
  const local = "**" + ep("todos");
  await p.route(local, (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 503, json: { error: "Offline" } })
      : route.fallback(),
  );
  await button("Add to My Day").click();
  await expect(detail.getByRole("alert")).toBeVisible();
  assert.equal((await get(ep("todos"))).revision, todos.revision);
  await p.unroute(local);
  await button("Add to My Day").click();
  await expect(detail).toContainText("In My Day");
  await expect(detail.getByRole("alert")).toHaveCount(0);
  await p.setViewportSize({ width: 320, height: 780 });
  await expect(detail).toBeVisible();
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.evaluate(
    (id) => localStorage.setItem("atlas.studio.v1:" + id, JSON.stringify({ theme: "ion" })),
    companyId,
  );
  await restart();
  await p.reload();
  await button("Review").click();
  await expect(detail).toContainText("80%");
  await shot("ion");
  assert.deepEqual(await check(p), []);
  if (p.context().browser().browserType().name() === "firefox") {
    await p.emulateMedia({ reducedMotion: "no-preference" });
    const target = filter("Gaining");
    await target.hover();
    await p.mouse.down();
    const press = await target.evaluate(async (n) => {
      getComputedStyle(n).transform;
      for (const effect of n.getAnimations()) effect.updatePlaybackRate(0.1);
      await new Promise((r) => setTimeout(r, 220));
      return { transform: getComputedStyle(n).transform, timing: getComputedStyle(n).transitionDuration };
    });
    await p.mouse.up();
    save("pressed.json", press);
    assert.notEqual(press.transform, "none");
  }
  const end = await get(ep("todos"));
  assert.equal(end.revision, todos.revision + 1);
  assert.equal(end.items[0].meta.planned, now);
  assert.equal(end.items[0].dueDate, day(-2));
  assert.equal(end.items[0].completedAt, null);
  console.log(
    "Review, deadlines, report safety, prerequisites, failed save and retry, My Day, restart, Ion and Aurora passed",
  );
  assert.equal(end.reports[0].state, "pending");
});
