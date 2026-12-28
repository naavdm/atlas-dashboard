// Synthetic local plans and time in the harness's throwaway workspace.
const { run, expect, assert, save } = require("./harness.cjs");
const { desktopSizes } = require("./review-screens.cjs");
const { randomUUID: id } = require("node:crypto");
const { writeFileSync } = require("node:fs");
const { check } = require("./audit.cjs");
run(async ({ p, visit, button, label, shot, root, companyId, get, ep, post, stop, start, restart }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const now = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });
  const day = (n) => new Date(Date.parse(now) - n * 86400000).toISOString().slice(0, 10);
  const at = (n) => day(n) + "T10:00:00.000Z";
  const tomorrow = day(-1);
  const titles = [
    "Review pull requests",
    "Build search filters",
    "Test calendar sync",
    "Write the release notes",
    "Review analytics",
    "Polish project cards",
    "Check accessibility",
  ];
  for (const [revision, title] of titles.entries()) {
    await post(ep("todos"), {
      action: "create",
      requestId: id(),
      id: id(),
      expectedRevision: revision,
      title,
      project: "Orbit",
      dueDate: null,
      meta: { planned: tomorrow, minutes: 60 },
    });
  }
  await post(ep("planner"), {
    expectedRevision: 0,
    requestId: id(),
    change: {
      action: "events",
      data: {
        id: id(),
        day: tomorrow,
        from: "09:00",
        until: "10:00",
        title: "Morning meeting",
        project: "",
        color: "mint",
        location: "",
        repeat: null,
        ends: null,
      },
    },
  });
  const plan = p.getByRole("dialog", { name: "Find time" });
  const slots = plan.getByRole("list", { name: "Proposed time blocks" }).locator("li");
  const buffer = plan.locator(".df-buffer");
  const input = label("Buffer in minutes");
  async function open() {
    await visit();
    await button("Plan my day").click();
    await button("Plan tomorrow").click();
    await button("Find time").click();
    await expect(slots).toHaveCount(7);
  }
  await open();
  await expect(buffer).toContainText("0 of 14 days");
  await button("Set buffer").click();
  await input.fill("120");
  await button("Apply buffer").click();
  await expect(slots).toHaveCount(5);
  await button("Back").click();
  await p.keyboard.press("Escape");
  const todos = await get(ep("todos")),
    planner = await get(ep("planner"));
  Object.assign(todos, { audit: [], version: 1, originalDays: [] });
  const [picked, extra] = todos.items;
  const history = [45, 15, 0, null, 65, 90, 35, null, 55, 45, 75, null, 0, 45];
  history.forEach((value, i) => {
    const n = i + 1;
    if (value === null) return;
    const created = at(n);
    todos.originalDays.push({ day: day(n), savedAt: created, tasks: [{ id: picked.id, minutes: 60 }] });
    const t = value ? extra : picked;
    planner.time.push({
      created,
      modified: created,
      data: {
        id: id(),
        title: t.title,
        project: t.project,
        taskId: t.id,
        at: created,
        kind: "manual",
        minutes: value || 60,
      },
    });
  });
  await stop();
  writeFileSync(root + "/" + companyId + "/planner.json", JSON.stringify(planner));
  writeFileSync(root + "/" + companyId + "/todos.json", JSON.stringify(todos));
  await start();
  const baseline = await get(ep("todos")),
    before = await get(ep("planner"));
  await open();
  await expect(buffer).toContainText("11 of 14 days");
  await expect(button("Keep 45 min open")).toBeVisible();
  await button("Dismiss").click();
  await expect(button("Show planning buffer")).toBeFocused();
  await expect(slots).toHaveCount(7);
  await button("Show planning buffer").click();
  await button("Adjust").click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("45");
  for (const invalid of ["", "0", "3.5", "421"]) {
    await input.fill(invalid);
    await expect(button("Apply buffer")).toBeDisabled();
    await expect(button("Save plan + 7 blocks")).toBeDisabled();
  }
  await input.fill("120");
  await input.press("Enter");
  await expect(slots).toHaveCount(5);
  await label("Limit in minutes").fill("120");
  await expect(slots).toHaveCount(2);
  await button("Remove buffer").click();
  await expect(slots).toHaveCount(2);
  await label("Limit in minutes").fill("");
  await expect(slots).toHaveCount(7);
  await buffer.locator("summary").click();
  await expect(buffer.getByRole("listitem")).toHaveCount(14);
  const sizes = {};
  for (const [width, height] of desktopSizes) {
    await p.setViewportSize({ width, height });
    await p.evaluate(() => document.fonts.ready);
    const measurements = await plan.evaluate((e) => ({
      width: e.clientWidth,
      split:
        e.querySelector(".df-buffer").getBoundingClientRect().right <
        e.querySelector(".df-proposals").getBoundingClientRect().left,
      lastVisible:
        e.querySelector(".df-list li:last-child").getBoundingClientRect().bottom <=
        e.querySelector(".dp-body").getBoundingClientRect().bottom + 1,
      over: [e, ...e.querySelectorAll(".dp-body,.df-buffer,.df-history-bars,.df-row,.df-footer,.df-settings")]
        .filter((n) => n.scrollWidth > n.clientWidth + 2)
        .map((n) => n.className),
      fits: e.getBoundingClientRect().bottom <= innerHeight + 1,
    }));
    sizes[width] = measurements;
    save("widths.json", sizes);
    assert.deepEqual(measurements.over, []);
    assert(measurements.fits && measurements.split);
    if (width >= 1850) assert(measurements.lastVisible, JSON.stringify(measurements));
    if (width === 1850 || width === 2515) {
      await plan.locator(".dp-body").evaluate((n) => (n.scrollTop = 0));
      await shot(width === 1850 ? "tv" : "monitor");
    }
  }
  assert.deepEqual(await check(p), []);
  await buffer.locator("summary").click();
  await button("Keep 45 min open").focus();
  await p.keyboard.press("Enter");
  await expect(slots).toHaveCount(6);
  await expect(buffer).toContainText("1h left open");
  await expect(plan).toContainText("Kept open for your buffer");
  await button("Check again").click();
  await expect(slots).toHaveCount(6);
  await shot("accepted");
  assert.deepEqual(await check(p), []);
  assert.deepEqual(await get(ep("todos")), baseline);
  assert.deepEqual(await get(ep("planner")), before);
  await button("Save plan + 6 blocks").click();
  await expect(plan).toHaveCount(0);
  await restart();
  const after = await get(ep("todos"));
  const blocks = after.items.map((t) => t.meta?.block).filter(Boolean);
  assert.equal(blocks.length, 6);
  assert(blocks.every((b) => b.day === tomorrow && b.from >= "10:00" && b.until <= "16:00"));
  assert.equal(after.originalDays.find((d) => d.day === tomorrow).tasks.length, 7);
  assert.deepEqual(await get(ep("planner")), before);
  await visit("/#settings/display");
  await p.getByRole("radio", { name: "Ion", exact: true }).check();
  await visit();
  await button("Plan my day").click();
  await button("Plan tomorrow").click();
  await button("Find time").click();
  await expect(button("Keep 45 min open")).toBeVisible();
  await button("Adjust").click();
  await input.fill("61");
  await expect(button("Apply buffer")).toBeDisabled();
  await input.fill("30");
  await button("Apply buffer").click();
  await expect(slots).toHaveCount(0);
  await expect(buffer).toContainText("30 min buffer");
  await shot("ion");
  assert.deepEqual(await check(p), []);
  console.log("Planning buffer passed", Object.keys(sizes).join(", "));
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
