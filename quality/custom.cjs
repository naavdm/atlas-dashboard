const { run, expect, assert } = require("./harness.cjs");
const { readFileSync } = require("node:fs");
const { randomUUID: id } = require("node:crypto");
const { check } = require("./audit.cjs");
run(async ({ p, visit, button, label, shot, get, post, ep, ready, restart }) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(new Date());
  const task = id(),
    deadline = id(),
    goal = id();
  for (const [i, t] of [
    { title: "Prepare review", id: task },
    { title: "Tag candidate", id: id(), meta: { depends: [task] } },
    { title: "Excluded", id: id(), project: "Other" },
  ].entries())
    await post(ep("todos"), {
      action: "create",
      project: "Orbit",
      dueDate: today,
      ...t,
      expectedRevision: i,
      requestId: id(),
    });
  await post(ep("deadlines"), {
    action: "create",
    title: "Orbit beta",
    dueDate: today,
    id: deadline,
    requestId: id(),
    expectedRevision: 0,
  });
  await post(ep("planner"), {
    expectedRevision: 0,
    requestId: id(),
    change: {
      action: "goals",
      data: {
        title: "Review project",
        id: goal,
        color: "ocean",
        archived: false,
        description: "",
        unit: "tasks",
        target: 10,
        due: today,
        project: "",
        source: "tasks",
        routine: null,
        parent: null,
      },
    },
  });
  await p.addInitScript({ path: require.resolve("axe-core") });
  const dialog = p.getByRole("dialog"),
    select = (name, value) => dialog.getByRole("combobox", { name, exact: true }).selectOption(value);
  await visit("/#widgets");
  await button("Create widget").click();
  await label("Widget title").fill("My release queue");
  await select("Data source", "checklist");
  await select("Show tasks", "day");
  await select("Project", "Orbit");
  await expect(dialog).toContainText("Tag candidate");
  await expect(dialog).not.toContainText("Excluded");
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await button("Save widget").click();
  await button("Place on Home").click();
  await button("Save").click();
  const card = p.locator(".ac-customA");
  await expect(card).toContainText("My Day · 2");
  await expect(card.getByRole("checkbox", { name: /Tag candidate/ })).toBeDisabled();
  await card.getByRole("checkbox", { name: "Complete Prepare review" }).click();
  await expect(card.getByRole("checkbox", { name: /Tag candidate/ })).toBeEnabled();
  await expect(card).toContainText("My Day · 1");
  assert((await get(ep("todos"))).items.find((t) => t.id === task).completedAt);
  await button("Customize Home").click();
  await button("Widget library").click();
  await label("Search widgets").fill("release queue");
  await expect(button("Go to My release queue")).toBeVisible();
  await button("Back to layout").click();
  await button("Done").click();
  await button("My release queue").click();
  const openShare = async () => {
    const summary = p.getByText("Share a design", { exact: true });
    if (!(await summary.evaluate((el) => el.closest("details").open))) await summary.click();
  };
  await button("Edit widget").waitFor();
  await openShare();
  const [file] = await Promise.all([p.waitForEvent("download"), button("Export design").click()]);
  const design = readFileSync(await file.path(), "utf8");
  assert.equal(JSON.parse(design).filter, "day");
  for (const word of ["Orbit", "My release queue", "Tag candidate", today, task, "project"])
    assert(!design.includes(word));
  await p.getByRole("group", { name: "Custom slots" }).getByText("Widget B", { exact: true }).click();
  await button("Create widget").waitFor();
  await openShare();
  const choose = (raw) =>
    label("Import design").setInputFiles({
      name: "atlas-widget.json",
      mimeType: "application/json",
      buffer: Buffer.from(raw),
    });
  await choose(JSON.stringify({ ...JSON.parse(design), project: "Untrusted" }));
  await expect(p.getByRole("alert")).toContainText("No changes were made");
  await choose(design);
  await expect(label("Widget title")).toHaveValue("");
  await expect(dialog.getByRole("combobox", { name: "Project", exact: true })).toHaveValue("");
  assert.equal((await get(ep("planner"))).widgets.length, 1);
  await label("Widget title").fill("Release window");
  await select("Data source", "countdown");
  await label("Target date").fill("2000-01-02");
  await expect(dialog.locator(".st-countdown")).toContainText("days past");
  await select("Count down to", "goal");
  await select("Goal due date", goal);
  await expect(dialog.locator(".st-countdown")).toContainText("Review project");
  await select("Count down to", "deadline");
  await select("Saved deadline", deadline);
  await expect(dialog.locator(".st-countdown")).toContainText("Today");
  await p.setViewportSize({ width: 320, height: 590 });
  await expect(p.locator("body")).toBeVisible();
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= 320));
  assert.deepEqual(await check(p), []);
  await button("Save widget").click();
  // Wait for the saved card and the server commit. The editor preview contains the same date.
  await expect(dialog).toHaveCount(0);
  await expect(p.locator("button.st-countdown")).toContainText("Orbit beta");
  assert.equal((await get(ep("planner"))).widgets.length, 2);
  await restart();
  await p.reload();
  await ready();
  await expect(p.locator(".st-countdown")).toContainText("Today");
  await shot("countdown");
  await post(ep("deadlines"), { action: "remove", id: deadline, requestId: id(), expectedRevision: 1 });
  await p.reload();
  await ready();
  await expect(p.getByText(/This date is unavailable/)).toBeVisible();
  await button("Edit widget").click();
  await select("Count down to", "date");
  await label("Target date").fill(today);
  await button("Save widget").click();
  await p.locator("button.st-countdown").click();
  await expect(p).toHaveURL(/#calendar/);
  assert.equal((await get(ep("planner"))).widgets.length, 2);
  console.log(
    "Filtered task checks, dependencies, public design export, validation, draft, deadlines, goal links, mobile, restart and missing date recovery passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
