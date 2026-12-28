const { run, expect, assert, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const input = (p, name) => p.getByRole("button", { name });
const reports = {};
async function capture(p, shot, name) {
  await p.evaluate(() => document.fonts.ready);
  const el = p.locator("dialog[open]").last();
  if (await el.count()) assert(await el.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), name);
  reports[name] = await check(p);
  save("audit.json", reports);
  await shot(name);
}
async function fresh({ p, visit, button, label, ready, shot, restart, get }) {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const started = Date.now();
  await visit();
  await input(p, /Guide me through setup/).click();
  await ready();
  await input(p, /Build projects/).click();
  await input(p, /Plan my day Tasks/).click();
  await button("Continue").click();
  await button("Continue").click();
  await button("Todoist").click();
  await button("Review Home").click();
  await label("Remember unconnected tools in Integrations on this device").check();
  await input(p, /Add a project and tasks/).click();
  const project = "Maple preview";
  const editor = p.getByRole("dialog", { name: "Plan your first day" });
  await editor.getByLabel("New project", { exact: true }).fill(project);
  await label("Task 1").fill("Outline the release notes");
  await label("Task 1").press("Enter");
  await expect(label("Task 2")).toBeFocused();
  await label("Task 2").fill("Outline the release notes");
  await button("Review records").click();
  await expect(editor).toContainText("Give each task a different title");
  await label("Task 2").fill("Test the installer");
  await label("Task 2 in My Day").uncheck();
  await button("Task 1 details").click();
  await editor.getByRole("combobox", { name: "Priority", exact: true }).selectOption("high");
  await button("Add routine").click();
  await label("Routine name").fill("Check open reviews");
  await button("Add goal").click();
  await label("Goal title").fill("Ship the update");
  const path = (kind) => "/api/workspace/atlas/owner/" + kind + "/" + id;
  const id = (await get("/api/companies"))[0].id;
  await editor.evaluate((e) => (e.scrollTop = 0));
  await capture(p, shot, "draft-desktop");
  await p.setViewportSize({ width: 390, height: 844 });
  await capture(p, shot, "draft-phone");
  await button("Review records").click();
  await expect(p.locator(".az-wizard")).toContainText("Maple preview");
  await expect(p.locator(".az-selection")).toContainText("project · 2 tasks · routine · goal");
  await expect(p.locator(".az-wizard")).toContainText("2 linked tasks");
  assert.equal((await get(path("todos"))).items.length, 0);
  assert.equal((await get(path("planner"))).goals.length, 0);
  await button("Live preview").click();
  const proposed = p.getByRole("dialog", { name: "Home preview" });
  await expect(proposed).toContainText("Includes your draft records");
  await expect(proposed.locator(".home-grid")).toContainText("Maple preview");
  await expect(proposed.locator('[data-column="left"] [data-widget="calendar"]')).toHaveCount(1);
  await expect(proposed.locator(".home-grid")).toContainText("Outline the release notes");
  await expect(proposed.locator(".home-grid")).not.toContainText("Test the installer");
  for (const width of [320, 390, 768, 1280, 1920]) {
    await p.setViewportSize({ width, height: width > 990 ? 945 : 844 });
    const result = await proposed.locator(".az-grid").evaluate((el) => {
      const grid = el.querySelector(".home-grid");
      const widths = [...grid.querySelectorAll(".home-personal-lane")].map(
        (e) => e.getBoundingClientRect().width,
      );
      return {
        viewport: el.clientWidth,
        overflow: el.scrollWidth - el.clientWidth,
        grid: grid.clientWidth,
        widths,
        dialGap: Math.max(0,...[...el.querySelectorAll(".home-personal-dials > :only-child")].map(e=>e.parentElement.clientWidth-e.getBoundingClientRect().width)),
      };
    });
    assert(result.overflow <= 1, JSON.stringify(result));
    assert(result.dialGap<=1, JSON.stringify(result));
    assert(
      result.widths.every((w) => w >= Math.min(240, result.grid - 2)),
      JSON.stringify(result),
    );
    if (width < 580)
      assert(
        result.widths.every((w) => Math.abs(w - result.grid) < 2),
        JSON.stringify(result),
      );
    if (width === 390 || width === 1280)
      await capture(p, shot, width === 390 ? "proposed-day" : "proposed-desk");
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await button("Back to review").click();
  await expect(p.locator(".home-grid")).not.toContainText("Outline the release notes");
  assert.equal((await get(path("todos"))).items.length, 0);
  assert.equal((await get(path("planner"))).routines.length, 0);
  const state = await p.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  assert(!state.includes("Maple preview") && !state.includes("installer"));
  await button("Edit records").click();
  await label("Task 1").fill("Do not save");
  await editor.getByRole("button", { name: "Cancel" }).click();
  await expect(p.locator(".az-wizard")).not.toContainText("Do not save");
  await button("Apply changes").click();
  await expect(p.locator(".az-wizard")).toContainText("ready to go", { timeout: 20000 });
  await expect(p.locator(".az-wizard")).toContainText("Your setup list");
  await capture(p, shot, "finish-phone");
  await input(p, /Import tasks from a file/).click();
  await expect(p.getByRole("dialog", { name: "Task files" })).toBeVisible();
  await p.keyboard.press("Escape");
  await visit("/#home");
  await expect(p.locator(".tasks-panel")).toContainText("Outline the release notes");
  await expect(p.locator(".tasks-panel")).not.toContainText("Test the installer");
  const before = await get(path("todos")),
    goals = await get(path("planner"));
  assert.equal(before.projects[0].name, project);
  assert.equal(before.items.length, 2);
  assert.equal(before.items[0].meta.priority, "high");
  assert.equal(goals.routines.length, 1);
  assert(before.items.every((t) => t.meta.goal === goals.goals[0].data.id && t.project === project));
  await p.getByRole("checkbox", { name: "Outline the release notes", exact: true }).click();
  await expect.poll(async () => (await get(path("todos"))).items.filter((t) => t.completedAt).length).toBe(1);
  await expect(p.locator("dialog[open]")).toHaveCount(0);
  await restart();
  await p.reload();
  await ready();
  await visit("/#goals/" + goals.goals[0].data.id);
  await expect(p.locator(".st-metrics")).toContainText("50%");
  await visit("/#integrations");
  await expect(button("Set up Todoist")).toBeVisible();
  await capture(p, shot, "deferred");
  await button("Set up Todoist").click();
  await expect(p.getByRole("dialog", { name: "Connect Todoist" })).toContainText(
    /isolated preview|local installation|preview is/i,
  );
  await p.keyboard.press("Escape");
  await button("Dismiss Todoist").click();
  await p.reload();
  await ready();
  await expect(p.locator(".az-pending")).toHaveCount(0);
  console.log(
    "Guided draft, local apply, atomic links, optional tool list, task files, direct completion, restart survived in preview mode. Scripted QA with screenshots",
    Date.now() - started,
    "ms",
  );
}
async function assistant({ p, button, label, get, visit, shot }) {
  await p.addInitScript({ path: require.resolve("axe-core") });
  await visit();
  await input(p, /Set up Atlas with AI/).click();
  await expect(p.locator(".az-wizard")).toContainText("optional MCP helper");
  await expect(p.getByText("Use a local MCP client instead")).toHaveCount(0);
  const file = p.locator("dialog input[type=file]");
  await file.setInputFiles({
    name: "invalid.json",
    mimeType: "application/json",
    buffer: Buffer.from([195, 40]),
  });
  await expect(p.locator(".az-wizard")).toContainText("UTF-8");
  await expect(button("Review plan")).toBeDisabled();
  const plan = {
    version: 1,
    aims: ["plan", "build"],
    tools: ["hermes"],
    create: {
      project: { name: "Sample idea" },
      tasks: [
        { title: "Skip this one", today: true },
        { title: "Read notes", today: true },
      ],
    },
  };
  await file.setInputFiles({
    name: "plan.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(plan)),
  });
  await button("Review plan").click();
  await p.getByRole("checkbox", { name: /Skip this one/ }).uncheck();
  await button("Edit records").click();
  await expect(label("Task 1")).toHaveValue("Read notes");
  await label("Task 1").fill("Check feedback");
  await button("Review records").click();
  await button("Back").click();
  await expect(p.locator("#az-proposal")).toHaveValue(/Check feedback/);
  await button("Review plan").click();
  await expect(p.locator(".az-wizard")).not.toContainText("Skip this one");
  await button("Apply changes").click();
  await button("Open Home").click();
  const id = (await get("/api/companies"))[0].id;
  assert.deepEqual(
    (await get("/api/workspace/atlas/owner/todos/" + id)).items.map((row) => row.title),
    ["Check feedback"],
  );
  const storage = await p.evaluate(() => JSON.stringify(localStorage));
  assert(!storage.includes("Check feedback") && !storage.includes("atlas:setup-tools:"));
  await expect(p.locator(".tasks-panel")).toContainText("Check feedback");
  await capture(p, shot, "approved");
  console.log("AI draft selection and edit, invalid file, back, data minimization passed.");
}
(async () => {
  const opts = { empty: true, env: { ATLAS_PREVIEW: "1" } };
  await run(fresh, opts);
  await run(assistant, opts);
  assert(
    !Object.values(reports)
      .flat()
      .some((x) => ["serious", "critical"].includes(x.impact)),
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
