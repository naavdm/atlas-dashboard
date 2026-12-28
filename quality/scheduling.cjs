const { run, expect, assert, save } = require("./harness.cjs");
const { randomUUID: uuid } = require("node:crypto");
const { check } = require("./audit.cjs");
run(async ({ p, visit, button, label, post, ep, get, ready, restart, shot }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const [day, due] = await p.evaluate(() =>
    [1, 2].map((n) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA")),
  );
  await post(ep("planner"), {
    requestId: uuid(),
    expectedRevision: 0,
    change: {
      action: "events",
      data: {
        id: uuid(),
        title: "Morning meeting",
        project: "",
        day,
        from: "09:00",
        until: "10:00",
        color: "mint",
        location: "",
        repeat: null,
        ends: null,
      },
    },
  });
  await visit("/#tasks");
  await p.keyboard.press("Shift+t");
  await expect(label("Task title")).toBeFocused();
  await label("Task title").fill("Test the timer");
  await label("Due date").fill(due);
  await button("Schedule work").click();
  const pick = p.getByRole("dialog", { name: "Schedule work" });
  await pick.getByRole("button", { name: "Tomorrow", exact: true }).click();
  await expect(pick.getByLabel("Start time")).toHaveValue("10:00");
  await button("45m").click();
  await pick.getByLabel("Start time").fill("09:15");
  await expect(pick).toContainText("Overlaps Morning meeting");
  await expect(button("Use time")).toBeDisabled();
  await label("Allow this overlap").check();
  await expect(button("Use time")).toBeEnabled();
  await label("Start time").fill("09:25");
  await expect(button("Use time")).toBeDisabled();
  await shot("conflict");
  await button("10:00–10:45").click();
  await expect(button("Use time")).toBeEnabled();
  const audits = {};
  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [768, 1024],
    [1440, 940],
  ]) {
    await p.setViewportSize({ width, height });
    await shot("slots-" + width);
    assert(await pick.evaluate((d) => d.clientWidth + 1 >= d.scrollWidth), "overflow " + width);
    audits[width] = await check(p);
  }
  save("audit.json", audits);
  await button("Use time").click();
  await button("Create task").click();
  await expect(button("Edit Test the timer")).toContainText("10:00–10:45");
  await p.getByLabel("More task views").selectOption("scheduled");
  await expect(button("Edit Test the timer")).toBeVisible();
  const first = (await get(ep("todos"))).items[0];
  assert.equal(first.dueDate, due);
  assert.deepEqual(first.meta.block, { day, from: "10:00", until: "10:45" });
  await p.getByLabel("More task views").selectOption("upcoming");
  await expect(p.locator(".st-task-groups")).toContainText("Test the timer");
  await p.getByLabel("More task views").selectOption("ready");
  await expect(button("Edit Test the timer")).toHaveCount(0);
  await p.getByLabel("More task views").selectOption("tomorrow");
  await expect(button("Edit Test the timer")).toBeVisible();
  await button("Select tasks").click();
  await label("Select Test the timer").check();
  await p.getByRole("combobox", { name: "Change", exact: true }).selectOption("plan:choose");
  const today = await p.evaluate(() => new Date().toLocaleDateString("en-CA"));
  await label("Planned date").fill(today);
  await button("Apply to 1").click();
  await button("My Day").click();
  await expect(button("Edit Test the timer")).toBeVisible();
  await p.keyboard.press("Shift+n");
  await expect(p.getByRole("dialog")).toBeVisible();
  await p.keyboard.press("Escape");
  await p.getByRole("link", { name: "Home", exact: true }).click();
  await button("Plan my day").click();
  const current = p.locator("details.dp-current");
  await expect(current).toContainText("Already in My Day");
  if (!(await current.evaluate(d => d.open))) await current.locator("summary").click();
  await button("Schedule Test the timer").click();
  await expect(pick.getByLabel("Start time")).toHaveValue("10:00");
  await p.keyboard.press("Escape");
  await expect(p.getByRole("dialog", { name: "Plan my day" })).toBeVisible();
  await p.keyboard.press("Escape");
  assert.equal((await get(ep("todos"))).items[0].meta.planned, today);
  await restart();
  await visit("/#calendar/" + day);
  await expect(p.locator(".cal-agenda")).toContainText("Scheduled");
  await expect(p.locator(".cal-agenda")).toContainText("10:00");
  await button("Schedule task").click();
  await p.locator(".ts-task").first().click();
  await label("Start time").fill("11:15");
  await pick.getByRole("button", { name: "Schedule task" }).click();
  await expect(p.locator(".cal-agenda")).toContainText("11:15");
  await shot("calendar");
  await p.getByRole("checkbox", { name: "Complete Test the timer" }).click();
  await expect(p.locator(".cal-agenda")).not.toContainText("Test the timer");
  assert((await get(ep("todos"))).items[0].completedAt);
  assert.deepEqual(
    Object.values(audits)
      .flat()
      .filter((x) => ["serious", "critical"].includes(x.impact)),
    [],
  );
  console.log(
    "Task block conflict, free time, duration, dates, restart, calendar rebooking and completion passed",
  );
});
