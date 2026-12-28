// Disposable data only. Project hours, dates and task names stay inside this profile.
const { run, save, assert, expect } = require("./harness.cjs");
const { desktopSizes } = require("./review-screens.cjs");
const { randomUUID: id } = require("node:crypto");
const { writeFileSync } = require("node:fs");
const { check } = require("./audit.cjs");

run(async ({ p, visit, button, label, shot, root, companyId, get, ep, stop, start, restart }) => {
  await p.context().addInitScript({ path: require.resolve("axe-core") });
  const now = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });
  const day = (n) => new Date(Date.parse(now) - n * 86400000).toISOString().slice(0, 10);
  const at = (n) => day(n) + "T10:00:00.000Z";
  await visit("/#projects");
  await button("New project").click();
  await label("Project name").fill("Orbit");
  await label("Objective").fill("Private release checklist");
  await button("Save project").click();
  await button("Weekly review").click();
  const dialog = p.getByRole("dialog", { name: "Weekly review · Orbit" });
  const control = (name) => dialog.getByRole("button", { name, exact: true });
  await expect(dialog).toContainText("No time logged for this project");
  await expect(dialog).toContainText("No original plan saved");
  await p.keyboard.press("Escape");
  await p.goto("about:blank");
  const todos = await get(ep("todos")),
    planner = await get(ep("planner"));
  Object.assign(todos, { audit: [], version: 1, originalDays: [] });
  const task = (title, project = "Orbit") => {
    const row = { title, project, id: id(), dueDate: null, completedAt: null, createdAt: at(15) };
    todos.items.push(row);
    return row;
  };
  const log = (n, row, minutes, title = row?.title) => {
    const created = at(n);
    planner.time.push({
      created,
      modified: created,
      data: {
        id: id(),
        title,
        project: row?.project ?? "Orbit",
        taskId: row?.id,
        kind: "manual",
        minutes,
        at: created,
      },
    });
  };
  const extra = task("Resolve sync regression"),
    other = task("Hidden project", "Orchid");
  const plan = (n, title, minutes, actual) => {
    const row = task(title);
    todos.originalDays.push({ day: day(n), savedAt: at(n), tasks: [{ id: row.id, minutes }] });
    log(n, row, actual);
  };
  plan(7, "Map the release flow", 90, 80);
  plan(6, "Review pull requests", 60, 95);
  plan(5, "Polish the launch page", 120, 110);
  plan(4, "Speed up search", 90, 145);
  log(3, extra, 40);
  plan(2, "Write release notes", 60, 60);
  plan(1, "Verify desktop builds", 90, 105);
  log(2, extra, 55);
  log(5, extra, 20);
  log(4, undefined, 30, "Design review");
  log(8, extra, 420);
  log(2, other, 180);
  await stop();
  writeFileSync(root + "/" + companyId + "/planner.json", JSON.stringify(planner));
  writeFileSync(root + "/" + companyId + "/todos.json", JSON.stringify(todos));
  await start();
  await visit("/#projects/Orbit");
  await button("Weekly review").waitFor();
  await p.setViewportSize({ width: 1850, height: 896 });
  await p.evaluate(() => document.fonts.ready);
  await shot("project");
  const elapsed = await button("Weekly review").evaluate(async (el) => {
    const begin = performance.now();
    el.click();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return performance.now() - begin;
  });
  const stats = dialog.locator(".wr-stats");
  await expect(stats).toContainText("12h 20m");
  await expect(stats).toContainText("5h 20m more");
  await expect(stats).toContainText("8h 30m");
  await expect(stats).toContainText("1h 15m");
  await expect(stats).toContainText("1h 45m");
  await expect(stats).toContainText("6 of 7 days");
  await expect(dialog).not.toContainText("Hidden project");
  const sizes = {};
  for (const [width, height] of desktopSizes) {
    await p.setViewportSize({ width, height });
    await p.evaluate(() => document.fonts.ready);
    sizes[width] = await dialog.evaluate((el) => ({
      width: el.clientWidth,
      height: el.clientHeight,
      content: el.scrollHeight,
      overflow: [el, ...el.querySelectorAll("button,.wr,.wr-columns,section,.wr-chart,.wr-between")]
        .filter((n) => n.scrollWidth > n.clientWidth + 2)
        .map((n) => n.className),
    }));
    save("sizes.json", { elapsed, sizes });
    assert.deepEqual(sizes[width].overflow, []);
    assert(sizes[width].width >= Math.min(960, width * 0.65));
    if (width === 1366) await shot("laptop");
    if (width === 1850 || width === 2515) await shot(width === 1850 ? "tv" : "monitor");
  }
  assert.deepEqual(await check(p), []);
  const bars = dialog.locator(".wr-chart button");
  await bars.nth(4).focus();
  await p.keyboard.press("Enter");
  await expect(dialog.locator(".wr-detail")).toContainText("No original plan saved");
  await expect(dialog.locator(".pw-ledger")).toContainText("No saved plan");
  await control("Show whole week").click();
  await control("Show more estimates").click();
  await expect(dialog.locator(".pw-task")).toHaveCount(6);
  await dialog.locator(".pw-task").first().click();
  await expect(label("Task title")).toHaveValue("Speed up search");
  await p.keyboard.press("Escape");
  const outside = dialog.locator(".pw-row").filter({ hasText: "Outside the plan" });
  if (p.context().browser().browserType().name() === "chromium") {
    const session = await p.context().newCDPSession(p);
    await session.send("Animation.enable");
    await session.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
    await p.emulateMedia({ reducedMotion: "no-preference" });
    await outside.hover();
    await p.mouse.down();
    await p.waitForTimeout(300);
    const pressed = await outside.evaluate((n) => getComputedStyle(n).transform);
    await p.mouse.up();
    save("pressed.json", { pressed });
    assert.notEqual(pressed, "none");
    await session.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await session.detach();
    await p.emulateMedia({ reducedMotion: "reduce" });
    await outside.click();
  }
  if (p.context().browser().browserType().name() === "firefox") {
    await p.emulateMedia({ reducedMotion: "no-preference" });
    await outside.hover();
    await p.mouse.down();
    const press = await outside.evaluate(async (n) => {
      getComputedStyle(n).transform;
      for (const effect of n.getAnimations()) effect.updatePlaybackRate(0.1);
      await new Promise((resolve) => setTimeout(resolve, 220));
      return { transform: getComputedStyle(n).transform, timing: getComputedStyle(n).transitionDuration };
    });
    await p.mouse.up();
    save("pressed.json", press);
    assert.notEqual(press.transform, "none");
    await p.emulateMedia({ reducedMotion: "reduce" });
    await outside.click();
  }
  await outside.click();
  const entries = dialog.locator(".wo-entry");
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText("Resolve sync regression");
  const record = planner.time.find((r) => r.data.minutes === 55);
  await expect(entries.first()).toHaveAttribute(
    "href",
    "#time/" + encodeURIComponent("entry:" + record.data.id),
  );
  await shot("outside");
  const next = p.context().waitForEvent("page");
  await entries.first().click();
  const opened = await next;
  await opened.locator("#atlas-launch").waitFor({ state: "hidden", timeout: 17000 });
  await opened.getByText("Resolve sync regression", { exact: true }).first().waitFor();
  await opened.close();
  await control("Previous seven days").click();
  await expect(stats).toContainText("7h");
  await expect(stats).toContainText("No logs in prior week");
  await control("Latest").click();
  await expect(control("Next seven days")).toBeDisabled();
  await bars.nth(2).click();
  await control("Log time").click();
  await expect(label("Day")).toHaveValue(day(5));
  await p.getByRole("textbox", { name: "Activity", exact: true }).fill("Retro");
  await label("Minutes").fill("10");
  await button("Save entry").click();
  await expect(stats).toContainText("12h 30m");
  await control("Track with AI").click();
  const ai = p.getByRole("dialog", { name: "Track with AI" });
  const text = ai.getByRole("textbox", { name: "Instructions to share" });
  assert(!(await text.inputValue()).includes(day(7)));
  await ai.getByLabel("Include totals").check();
  assert((await text.inputValue()).includes(day(7)));
  await ai.getByRole("button", { name: "Automate with MCP" }).click();
  const rule = await text.inputValue();
  assert(!rule.includes(day(7)));
  // Never touch the operator's clipboard during QA.
  await p.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {
          throw Error("denied");
        },
      },
    }),
  );
  await ai.getByRole("button", { name: "Copy instructions" }).click();
  await expect(ai).toContainText("Text selected.");
  await expect(text).toBeFocused();
  await ai.getByRole("heading", { name: "Track with AI" }).click();
  assert(
    rule.includes("atlas_propose_progress") &&
      !rule.includes("Private release") &&
      !rule.includes("regression"),
  );
  await ai.getByRole("button", { name: "One-time report" }).click();
  await ai.getByRole("button", { name: "Automate with MCP" }).click();
  assert.equal(await text.evaluate((el) => el.scrollTop), 0);
  await shot("assistant");
  assert.deepEqual(await check(p), []);
  await ai.getByRole("button", { name: "Connect an MCP client" }).click();
  await expect(p.getByRole("combobox", { name: "Client permissions" })).toHaveValue("read");
  await p.keyboard.press("Escape");
  await ai.getByRole("button", { name: "One-time report" }).click();
  await ai.getByRole("button", { name: "Import reply" }).click();
  const report = {
    project: "Other",
    agent: "QA",
    observedAt: at(1),
    percent: 58,
    summary: "Checked progress",
    evidence: ["Build result"],
  };
  await p.getByRole("textbox", { name: "Report JSON", exact: true }).fill(JSON.stringify(report));
  await button("Add for review").click();
  await expect(p.getByRole("dialog")).toContainText("different project");
  await p
    .getByRole("textbox", { name: "Report JSON", exact: true })
    .fill(JSON.stringify({ ...report, project: "Orbit" }));
  await button("Add for review").click();
  await expect(p.locator("dialog[open]")).toHaveCount(0);
  await restart();
  assert.equal((await get(ep("todos"))).reports[0].state, "pending");
  assert.equal((await get(ep("planner"))).time.find((r) => r.data.title === "Retro").data.project, "Orbit");
  await visit("/#projects/Orbit");
  await button("Weekly review").click();
  await expect(stats).toContainText("12h 30m");
  await p.keyboard.press("Escape");
  await p.evaluate(
    (id) => localStorage.setItem("atlas.studio.v1:" + id, JSON.stringify({ theme: "ion" })),
    companyId,
  );
  await p.reload();
  await button("Weekly review").click();
  await expect(stats).toContainText("12h 30m");
  await expect(dialog).toHaveCSS("font-family", /Atlas Display/);
  assert.deepEqual(await check(p), []);
  await shot("ion");
  console.log(
    "Project week, desktop sizes, entries, task editing, log save, private AI brief, report review and restart passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
