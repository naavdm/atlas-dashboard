const { run, expect, assert } = require("./harness.cjs");
run(async ({ p, visit, button, label, ready, shot, restart, get, ep }) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(Date.now());
  const day = (n) => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);
  await visit("/#calendar");
  await button("New event").click();
  await label("Event title").fill("Review");
  await label("From").fill("11:30");
  await label("Until").fill("12:00");
  await p.locator(".task-frequency select").selectOption("day");
  await button("Add event").click();
  const agenda = p.locator(".st-calendar .cal-open");
  await agenda.filter({ hasText: "Review" }).click();
  await expect(button("This occurrence")).toHaveAttribute("aria-pressed", "true");
  await label("Date").fill(day(1));
  await label("Event title").fill("Postponed");
  await button("Save occurrence").click();
  await expect(agenda).toHaveCount(0);
  await visit("/#calendar/" + day(1));
  await expect(agenda).toHaveCount(2);
  await agenda.filter({ hasText: "Review" }).click();
  await button("Skip this occurrence").click();
  await expect(agenda).toHaveCount(1);
  await restart();
  await p.reload();
  await ready();
  await agenda.filter({ hasText: "Postponed" }).click();
  await button("Entire series").click();
  await button("Restore " + day(1)).click();
  await button("Save event").click();
  await expect(agenda).toHaveCount(2);
  await agenda.filter({ hasText: "Postponed" }).click();
  await button("Restore original").click();
  await expect(agenda).toHaveCount(1);
  await button("Today").click();
  await expect(agenda).toHaveText(/Review/);
  const data = await get(ep("planner"));
  assert.equal(data.events.length, 1);
  assert.equal(data.events[0].data.exceptions.length, 0);
  console.log(
    "Recurring event creation, edit one date, same-day collision, skip, restart, restore from series and undo move passed",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
