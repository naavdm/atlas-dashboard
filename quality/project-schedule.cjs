// Real loopback stores and calendar conflict. Always an isolated test profile.
const { run, save, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID: id } = require("node:crypto");
const forecastProfile = require("./forecast-profile.cjs");
run(async (ctx) => {
  const { p, visit, button, shot, companyId, get, ep, post, restart } = ctx;
  await p.context().addInitScript({ path: require.resolve("axe-core") });
  const { before, ledger, weekdays } = await forecastProfile(ctx);
  const review = p.getByRole("dialog", { name: "Review schedule · Orbit" });
  const sessions = review.locator(".pf-session");
  const plans = p.getByRole("dialog", { name: "Project schedules · Orbit" });
  const consent = review.getByRole("checkbox", { name: /^Schedule .+ after deadline/ });
  await p.setViewportSize({ width: 1850, height: 896 });
  await visit("/#projects/Orbit");
  // Nested native dialogs must keep keyboard users inside the correct layer.
  // Escape returns to the exact control that opened it, without saving a plan.
  const forecast = button("Forecast");
  const open = button("Schedule work");
  await forecast.focus();
  await p.keyboard.press("Enter");
  await open.focus();
  await p.keyboard.press("Enter");
  await expect(review).toBeVisible();
  await p.keyboard.press("Tab");
  await expect(review.getByRole("button", { name: "Clear selection" })).toBeFocused();
  await p.keyboard.press("Tab");
  // Firefox also tabs to a scrollable region before its first control.
  if (await review.locator(".pf-sessions:focus").count()) await p.keyboard.press("Tab");
  await expect(sessions.first().locator("input")).toBeFocused();
  await p.keyboard.press("Space");
  await expect(sessions.first().locator("input")).not.toBeChecked();
  await p.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await p.keyboard.press("Escape");
  await expect(forecast).toBeFocused();
  assert.deepEqual(await get(ep("todos")), before);
  await forecast.click();
  await open.click();
  await expect(sessions.first()).toContainText("09:00–10:00");
  await expect(review).not.toContainText("Private meeting");
  await expect(button("Save to Calendar")).toBeDisabled();
  await shot("review");
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.evaluate(() => document.fonts.ready);
  await shot("desktop");
  await p.setViewportSize({ width: 1850, height: 896 });
  const audit = async (name) => {
    const problems = await check(p);
    save(name + ".json", problems);
    assert.deepEqual(problems, []);
  };
  await audit("review-axe");
  await review.getByLabel("Scope").selectOption("0");
  await review.getByLabel("Leave free each day").selectOption("90");
  await expect(review).not.toContainText("Sign Windows build");
  await button("Clear selection").click();
  await expect(button("Save to Calendar")).toBeDisabled();
  await button("Select all").click();
  await expect(review.locator(".pf-summary")).toContainText("6h");
  for (const [width, height] of [
    [2515, 1283],
    [1366, 768],
    [320, 676],
    [1850, 896],
  ]) {
    await p.setViewportSize({ width, height });
    await p.evaluate(() => document.fonts.ready);
    assert(await review.evaluate((d) => d.scrollWidth <= d.clientWidth + 1), "Dialog overflow at " + width);
    if (width === 2515) await shot("milestone");
  }
  await consent.check();
  const meeting = { ...ledger.events[0].data, id: id(), day: weekdays[0], from: "09:00", until: "09:30" };
  await post(ep("planner"), {
    requestId: id(),
    expectedRevision: ledger.revision,
    change: { action: "events", data: meeting },
  });
  await button("Save to Calendar").click();
  await expect(button("Refresh suggestions")).toBeVisible();
  assert.deepEqual(await get(ep("todos")), before);
  await shot("conflict");
  await button("Refresh suggestions").click();
  await expect(sessions.first()).toContainText("09:30–10:00");
  await expect(review.getByLabel("Scope")).toHaveValue("0");
  await expect(review.getByLabel("Leave free each day")).toHaveValue("90");
  await expect(button("Save to Calendar")).toBeDisabled();
  await button("Select all").click();
  await consent.check();
  const n = await sessions.count();
  await button("Save to Calendar").click();
  await expect(plans).toContainText(n + " sessions saved");
  await shot("saved");
  const updated = await get(ep("todos"));
  assert.equal(updated.revision, before.revision + 1);
  assert.equal(updated.items.length, before.items.length);
  assert.equal(
    updated.items.reduce((s, t) => s + (t.booking ? 1 + t.booking.more.length : 0), 0),
    n,
  );
  assert.deepEqual(updated.projects, before.projects);
  const protectedPlanner = await get(ep("planner"));
  assert.equal(protectedPlanner.revision, ledger.revision + 1);
  await audit("saved-axe");
  await button("Open Calendar").click();
  await expect(p).toHaveURL(/#calendar/);
  await expect(p.getByText("Verify offline recovery", { exact: true }).first()).toBeVisible();
  await p.evaluate(
    (id) => localStorage.setItem("atlas.studio.v1:" + id, JSON.stringify({ theme: "ion", density: "large" })),
    companyId,
  );
  await p.goto("about:blank");
  await restart();
  assert.deepEqual(await get(ep("todos")), updated);
  await visit("/#projects/Orbit");
  await button("Forecast").click();
  await p.setViewportSize({ width: 1366, height: 768 });
  await p.evaluate(() => document.fonts.ready);
  const list = p.locator(".pf-scroll").first();
  const canScroll = () => list.evaluate((el) => el.scrollHeight > el.clientHeight);
  if (await canScroll()) {
    await expect(list).toHaveAccessibleName("Milestone forecast");
    await button("Try dates").focus();
    await p.keyboard.press("Tab");
    await expect(list).toBeFocused();
    await p.keyboard.press("End");
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  } else {
    await expect(list).not.toHaveAttribute("tabindex", "0");
  }
  await button("Saved schedules").click();
  await expect(plans).toBeVisible();
  assert(await plans.evaluate((d) => d.scrollWidth <= d.clientWidth + 1));
  await audit("ion-axe");
  await button("Undo schedule").click();
  await shot("ion-undo");
  await button("Remove reservations").click();
  await expect(plans).toContainText("Schedule undone");
  const undone = await get(ep("todos"));
  assert.equal(undone.revision, updated.revision + 1);
  assert.deepEqual(undone.items, before.items);
  assert.deepEqual(await get(ep("planner")), protectedPlanner);
  await button("Done").click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  console.log(
    "Review, scope, late confirmation, new meeting, recheck, save, Calendar, restart and selective undo passed.",
  );
});
