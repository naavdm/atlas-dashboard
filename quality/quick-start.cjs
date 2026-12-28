const { run, expect, save, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const size = { width: 1850, height: 896 };
const options = { empty: true, viewport: size };
const start = (p) => p.getByRole("button", { name: /^Plan my first day/ }).click();
const dialog = (p) => p.getByRole("dialog", { name: "Plan my first day" });
const path = async (get) => "/api/workspace/atlas/owner/todos/" + (await get("/api/companies"))[0].id;

async function timed({ p, visit, label, button, restart, get, ready, shot }) {
  const events = [];
  p.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/api/workspace/"))
      events.push([r.url().split("/")[6], r.postDataJSON()?.action]);
  });
  const t = Date.now();
  await visit();
  const welcomeMs = Date.now() - t;
  await start(p);
  await expect(dialog(p)).toBeVisible();
  await ready();
  const planMs = Date.now() - t;
  await label("Project name").fill("Orbit");
  await label("Task 1").fill("Review the release notes");
  await label("Estimate for task 1 in minutes").fill("15");
  await label("Task 1").press("Enter");
  await label("Task 2").fill("Check offline mode");
  await expect(dialog(p).getByRole("region", { name: "Home preview" })).toContainText("2 tasks");
  const endpoint = await path(get);
  assert.equal((await get(endpoint)).items.length, 0);
  await button("Save plan").click();
  const tasks = p.locator(".tasks-panel");
  const task = tasks.getByRole("checkbox", { name: "Review the release notes" });
  const projects = p.locator("[data-widget=projects]");
  await expect(task).toBeVisible();
  await expect(projects).toContainText("Orbit");
  await expect(p.locator("[data-widget=calendar]")).toContainText("Check offline mode");
  const usefulHomeMs = Date.now() - t;
  await task.click();
  await expect(projects).toContainText("50%");
  await expect(tasks.locator("[data-view=day]")).toContainText("My Day 1");
  const completedMs = Date.now() - t;
  save("measured.json", { welcomeMs, planMs, usefulHomeMs, completedMs, events });
  assert(completedMs < 120000);
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await shot("home");
  const before = await get(endpoint);
  assert.equal(before.revision, 2);
  assert.equal(before.projects.length, 1);
  assert.equal(before.items.length, 2);
  assert.equal(before.items.filter((x) => x.completedAt).length, 1);
  assert.equal(events.filter((x) => x[1] === "planDay").length, 1);
  await p.goto("about:blank");
  await restart();
  await visit();
  await expect(projects).toContainText("50%");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  assert.deepEqual(await get(endpoint), before);
  console.log("Automated time to real work on Home in ms", usefulHomeMs, "and first completion", completedMs);
}
async function resume({ p, visit, label, button, restart, get, shot, ready }) {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const report = {};
  const inspect = async (name) => {
    await p.evaluate(() => document.fonts.ready);
    report[name] = await check(p);
    save("access.json", report);
    await shot(name);
  };
  await visit();
  await inspect("welcome");
  await p.setViewportSize({ width: 1366, height: 768 });
  await expect(button("Skip setup")).toBeInViewport();
  await start(p);
  await expect(dialog(p)).toBeVisible();
  await ready();
  await label("Project name").fill("Northstar");
  await label("Task 1").fill("Build the first prototype");
  await label("Estimate for task 1 in minutes").fill("45");
  await label("Task 1").press("Enter");
  await label("Task 2").fill("Draft the announcement");
  await button("Plan task 2 today").click();
  await inspect("laptop");
  await p.setViewportSize({ width: 2515, height: 1283 });
  await inspect("monitor");
  for (const [width, height] of [
    [320, 610],
    [768, 980],
    [1366, 768],
  ]) {
    await p.setViewportSize({ width, height });
    assert(
      await dialog(p).evaluate((d) =>
        [d, d.querySelector(".dp-body")].every((e) => e.scrollWidth <= e.clientWidth + 1),
      ),
      "Overflow at " + width,
    );
    await expect(button("Save plan")).toBeInViewport();
  }
  await button("Maybe later").click();
  await button("Save draft on this device").click();
  await button("Open Home").click();
  const endpoint = await path(get);
  assert.equal((await get(endpoint)).items.length, 0);
  await restart();
  await visit("/#settings");
  await button("Resume setup").click();
  await expect(p.locator(".az-wizard").first()).toContainText("Draft the announcement");
  await button("Apply changes").click();
  await button("Open Home").click({ timeout: 20000 });
  const stored = await get(endpoint);
  assert.equal(stored.projects.length, 1);
  assert.equal(stored.items.length, 2);
  assert.equal(stored.items.filter((t) => t.meta?.planned).length, 1);
  assert.equal(stored.items.find((t) => t.title.startsWith("Build")).meta.minutes, 45);
  assert.deepEqual(Object.values(report).flat(), []);
  console.log("Welcome, review, consent, restart and resume with the original date and estimate passed.");
}
async function more({ p, visit, label, button, get, ready, shot }) {
  await p.setViewportSize({ width: 384, height: 718 });
  await visit();
  await start(p);
  await ready();
  await label("Task 1").fill("Choose the first milestone");
  await label("Task 1").press("Enter");
  await label("Task 2").fill("Confirm the release date");
  await button("More options").click();
  await expect(label("Task 1")).toHaveValue("Choose the first milestone");
  await expect(button("Import tasks")).toBeVisible();
  await button("Save plan").click();
  const todo = p.locator(".tasks-panel");
  await expect(todo).toContainText("Choose the first milestone");
  await expect(todo.locator('[data-view="day"]')).toBeFocused();
  await expect(todo.getByRole("checkbox", { name: "Choose the first milestone" })).toBeInViewport({ ratio: 1 });
  await expect(todo.getByRole("checkbox", { name: "Confirm the release date" })).toBeInViewport({ ratio: 1 });
  await shot("visible-first-task");
  const result = await get(await path(get));
  assert.equal(result.projects?.length || 0, 0);
  assert.equal(result.items.length, 2);
}
async function deferred({ p, visit, button, label, shot, get }) {
  let reads = 0,
    writes = 0;
  await p.route("**/api/workspace/atlas/owner/connections/**", async (route) => {
    if (route.request().method() === "POST") writes++;
    else reads++;
    await route.fulfill({ status: 503, json: { error: "Test connection unavailable" } });
  });
  await visit();
  await p.getByRole("button", { name: /^Guide me/ }).click();
  await p.getByRole("button", { name: /^Plan my day Tasks/ }).click();
  await button("Continue").click();
  await button("Continue").click();
  await button("Todoist").click();
  await expect(p.locator(".az-wizard").first()).toContainText("Pick tools now");
  await button("Review Home").click();
  await expect(p.locator(".az-wizard").first()).toContainText("Finish connecting Todoist later");
  await label("Remember unconnected tools in Integrations on this device").check();
  await shot("deferred");
  await button("Apply changes").click();
  await button("Open Home").click({ timeout: 20000 });
  assert.equal((await get(await path(get))).items.length, 0);
  assert(reads > 0);
  assert.equal(writes, 0);
  console.log("Connection outage preserved local setup, with no writes to readers or tasks.");
}
(async () => {
  for (const scenario of [timed, resume, more, deferred]) await run(scenario, options);
})();
