// Disposable historical plans only. Never write into a real workspace.
const { run, save, assert, expect } = require("./harness.cjs");
const { desktopSizes } = require("./review-screens.cjs");
const { randomUUID: id } = require("node:crypto");
const { writeFileSync } = require("node:fs");
const { check } = require("./audit.cjs");
run(async ({ p, visit, button, shot, root, companyId, get, ep, stop, start, restart }) => {
  await p.context().addInitScript({ path: require.resolve("axe-core") });
  const now = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });
  const day = (n) => new Date(Date.parse(now) - n * 86400000).toISOString().slice(0, 10);
  const at = (n) => day(n) + "T10:00:00.000Z";
  const todos = await get(ep("todos")),
    planner = await get(ep("planner"));
  Object.assign(todos, { audit: [], version: 1, originalDays: [] });
  const task = (title, project) => {
    const row = { title, project, id: id(), dueDate: null, completedAt: null, createdAt: at(12) };
    todos.items.push(row);
    return row;
  };
  const build = task("Review pull requests", "Orbit"),
    docs = task("Write release notes", "Docs"),
    design = task("Polish the launch page", "Website"),
    extra = task("Investigate sync failure", "Orbit"),
    support = task("Answer support requests", "Website"),
    review = task("Review API changes", "Orbit"),
    notes = task("Update setup guide", "Docs");
  const log = (n, row, minutes) => {
    if (!minutes) return;
    const created = at(n);
    planner.time.push({
      created,
      modified: created,
      data: {
        id: id(),
        title: row.title,
        project: row.project,
        taskId: row.id,
        kind: "manual",
        minutes,
        at: created,
      },
    });
  };
  const history = [
    [65, 25, 40, 20],
    [90, 30, 50, 45],
    [55, 60, 90, 0],
    [0, 0, 0, 65],
    [110, 20, 45, 20],
    [55, 30, 45, 0],
    [75, 30, 35, 15],
  ];
  history.forEach(([a, b, c, d], i) => {
    const n = i + 1;
    if (n !== 4)
      todos.originalDays.push({
        day: day(n),
        savedAt: at(n),
        tasks: [
          { id: build.id, minutes: 60 },
          { id: docs.id, minutes: 30 },
          { id: design.id, minutes: 60 },
        ],
      });
    log(n, build, a);
    log(n, docs, b);
    log(n, design, c);
    if (n === 2) {
      log(n, extra, 25);
      log(n, support, 20);
    } else if (n === 5) log(n, review, d);
    else if (n === 7) log(n, notes, d);
    else log(n, extra, d);
  });
  await stop();
  writeFileSync(root + "/" + companyId + "/planner.json", JSON.stringify(planner));
  writeFileSync(root + "/" + companyId + "/todos.json", JSON.stringify(todos));
  await start();
  const baseline = await get(ep("todos")),
    times = await get(ep("planner"));
  assert.equal(baseline.originalDays.length, 6);
  await visit("/#insights");
  const dialog = p.getByRole("dialog", { name: "Weekly review" });
  await button("Weekly review").click();
  await expect(dialog).toContainText("6 of 7 days");
  await expect(dialog.locator(".wr-stats")).toContainText("15h");
  await expect(dialog.locator(".wr-stats")).toContainText("1h 40m");
  await expect(dialog.locator(".wr-detail")).toContainText("20 min");
  await expect(dialog.locator("ul").first().locator("li").first()).toContainText("1h 30m over");
  const sizes = {};
  for (const [width, height] of desktopSizes) {
    await p.setViewportSize({ width, height });
    await p.evaluate(() => document.fonts.ready);
    const size = await dialog.evaluate((e) => ({
      width: e.clientWidth,
      height: e.clientHeight,
      content: e.scrollHeight,
      overflow: [e, ...e.querySelectorAll(".wr,.wr-columns,section,.wr-chart,button,.wr-between")]
        .filter((n) => n.scrollWidth > n.clientWidth + 2)
        .map((n) => n.className),
    }));
    sizes[width] = size;
    save("widths.json", sizes);
    assert.deepEqual(size.overflow, []);
    assert(size.width >= Math.min(960, width * 0.65));
    if (width === 1850 || width === 2515) await shot(width === 1850 ? "tv" : "monitor");
  }
  const outside = p.getByRole("dialog", { name: "Outside the plan" });
  const trigger = dialog.locator('[data-outside="week"]');
  await trigger.focus();
  await p.keyboard.press("Enter");
  await expect(outside.locator("[data-outside-back]")).toBeFocused();
  const groups = outside.locator(".wo-group"),
    rows = outside.locator(".wo-entry");
  await expect(groups).toHaveCount(4);
  await expect(rows).toHaveCount(5);
  await expect(groups.first()).toContainText("45 min");
  const widths = {};
  for (const [width, height] of desktopSizes) {
    await p.setViewportSize({ width, height });
    await p.evaluate(() => document.fonts.ready);
    const result = await outside.evaluate((e) => ({
      width: e.clientWidth,
      height: e.clientHeight,
      content: e.scrollHeight,
      overflow: [e, ...e.querySelectorAll(".wr,.wo-days,.wo-columns,section,button,.wr-between,.wo-entry")]
        .filter((n) => n.scrollWidth > n.clientWidth + 2)
        .map((n) => n.className),
    }));
    widths[width] = result;
    save("outside-widths.json", widths);
    assert.deepEqual(result.overflow, []);
    if (width === 1850 || width === 2515) await shot(width === 1850 ? "outside-tv" : "outside-monitor");
  }
  assert.deepEqual(await check(p), []);
  if (p.context().browser().browserType().name() === "chromium") {
    const session = await p.context().newCDPSession(p);
    await session.send("Animation.enable");
    await session.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
    await p.emulateMedia({ reducedMotion: "no-preference" });
    await groups.first().hover();
    await p.mouse.down();
    await p.waitForTimeout(300);
    const pressed = await groups
      .first()
      .evaluate((el) => ({
        scale: getComputedStyle(el).transform,
        timing: getComputedStyle(el).transitionDuration,
      }));
    await p.mouse.up();
    save("pressed.json", pressed);
    assert.notEqual(pressed.scale, "none");
    await session.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await p.emulateMedia({ reducedMotion: "reduce" });
    await groups.first().click();
    await session.detach();
  }
  await groups.first().click();
  await expect(rows).toHaveCount(2);
  await expect(outside.locator(".wr-detail")).toContainText("45 min");
  await outside.getByRole("button", { name: "Projects", exact: true }).click();
  await expect(groups).toHaveCount(3);
  await expect(groups.first()).toContainText("1h 5m");
  await groups.first().click();
  await expect(rows).toHaveCount(3);
  await shot("outside-project");
  await outside.getByRole("button", { name: "Clear filter" }).click();
  const days = outside.locator(".wo-days button");
  await expect(days.nth(4)).toBeDisabled();
  await days.nth(2).click();
  await expect(outside).toContainText("No outside work logged");
  await days.nth(7).click();
  await expect(rows).toHaveCount(1);
  const target = times.time.find((r) => r.data.taskId === extra.id && r.data.at === at(1)).data;
  await expect(rows.first()).toHaveAttribute("href", "#time/" + encodeURIComponent("entry:" + target.id));
  const pending = p.context().waitForEvent("page");
  await rows.first().click();
  const opened = await pending;
  try {
    await expect(opened.getByRole("heading", { name: "Time entry", exact: true })).toBeVisible();
    await expect(opened.locator(".st-split")).toContainText("20 min recorded");
    await expect(opened.locator(".st-split")).toContainText("Duration only");
    await expect(opened.locator(".st-split")).toContainText("20 min counted");
    assert.deepEqual(await check(opened), []);
    await opened.reload();
    await expect(opened.getByRole("button", { name: "Edit entry" })).toBeVisible();
    await opened.getByRole("button", { name: "Edit entry" }).click();
    await expect(opened.getByRole("dialog", { name: "Edit time entry" })).toBeVisible();
    await opened.keyboard.press("Escape");
    await opened.goto(opened.url().split("#")[0] + "#time/" + encodeURIComponent("entry:" + id()));
    await expect(opened.getByText("This time entry is no longer available.")).toBeVisible();
  } finally {
    await opened.close();
  }
  await p.bringToFront();
  await days.first().click();
  await expect(rows).toHaveCount(5);
  await outside.locator("[data-outside-back]").click();
  await expect(trigger).toBeFocused();
  await dialog.locator('[data-outside="day"]').click();
  await expect(rows).toHaveCount(1);
  await outside.locator("[data-outside-back]").click();
  await expect(dialog.locator('[data-outside="day"]')).toBeFocused();
  await dialog.locator(".wr-foot summary").click();
  await dialog.locator('[data-outside="summary"]').click();
  await expect(rows).toHaveCount(5);
  await outside.locator("[data-outside-back]").click();
  await expect(dialog.locator('[data-outside="summary"]')).toBeFocused();
  await expect(dialog.locator(".wr-breakdown")).toContainText("15h 50m");
  await expect(dialog.locator(".wr-breakdown")).toContainText("1h 5m");
  assert.deepEqual(await check(p), []);
  await dialog.locator(".wr-foot summary").click();
  const bars = dialog.locator(".wr-chart button");
  await bars.nth(3).focus();
  await p.keyboard.press("Enter");
  await expect(dialog.locator(".wr-detail")).toContainText("No saved plan");
  await expect(dialog.locator(".wr-detail")).toContainText("1h 5m");
  await button("Previous seven days").click();
  await expect(dialog).toContainText("0 of 7 days");
  await expect(dialog).toContainText("Save a plan");
  await button("Next seven days").click();
  await expect(button("Next seven days")).toBeDisabled();
  await p.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(button("Weekly review")).toBeFocused();
  await button("Previous insight period").click();
  await button("Weekly review").click();
  await expect(dialog).toContainText("0 of 7 days");
  await button("Next seven days").click();
  await expect(dialog).toContainText("6 of 7 days");
  await p.keyboard.press("Escape");
  await visit("/#settings/display");
  await p.getByRole("radio", { name: "Ion", exact: true }).check();
  await visit("/#insights");
  await button("Weekly review").click();
  await trigger.click();
  await expect(rows).toHaveCount(5);
  await shot("outside-ion");
  assert.deepEqual(await check(p), []);
  await restart();
  assert.deepEqual(await get(ep("todos")), baseline);
  assert.deepEqual(await get(ep("planner")), times);
  console.log("Weekly review passed", Object.keys(sizes).join(", "));
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
