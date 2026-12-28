const { run, assert, expect } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(async ({ p, visit, button, label, shot, get, post, ep, ready, restart }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const zone = "America/New_York";
  const instant = new Date().toISOString().slice(0, 10) + "T01:15:00Z";
  const stamp = instant.slice(0, 10).replaceAll("-", "") + "T01";
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(instant));
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(instant));
  await post(ep("calendars"), {
    action: "add",
    name: "Date bridge",
    provider: "file",
    color: "violet",
    source:
      [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "BEGIN:VEVENT",
        "UID:shift-test",
        "DTSTART:" + stamp + "1500Z",
        "DTEND:" + stamp + "4500Z",
        "SUMMARY:Remote meetup",
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n") + "\r\n",
  });
  await visit("/#settings");
  await p.setViewportSize({ width: 320, height: 627 });
  const dialog = p.getByRole("dialog");
  await button("Workday time zone").click();
  await dialog.getByRole("combobox", { name: "Time zone", exact: true }).selectOption(zone);
  await dialog.getByRole("combobox", { name: "Short date labels", exact: true }).selectOption("iso");
  await expect(dialog).toContainText("Local events");
  assert.deepEqual(await check(p), []);
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await shot("time-zone");
  await Promise.all([p.waitForEvent("load"), button("Apply and reload").click()]);
  await ready();
  await p.getByText("Current time zone · " + zone, { exact: true }).waitFor();
  await p.setViewportSize({ width: 1430, height: 840 });
  await visit("/#calendar/" + day);
  await expect(p.locator(".home-toolbar-date")).toHaveAttribute("title", zone);
  const agenda = p.locator(".cal-agenda");
  await expect(agenda).toContainText("Remote meetup");
  await expect(agenda).toContainText(clock);
  await expect(p.locator('[aria-current="date"]').first()).toHaveAttribute("aria-label", /^\d{4}-\d\d-\d\d/);
  await button("New event").click();
  await label("Event title").fill("Floating meeting");
  await label("From").fill("07:30");
  await label("Until").fill("08:00");
  await button("Add event").click();
  await expect(agenda).toContainText("Floating meeting");
  const event = (await get(ep("planner"))).events[0].data;
  assert.equal(event.from, "07:30");
  assert.equal(event.day, day);
  await visit("/#usage");
  await button("Log usage").click();
  await label("Provider").fill("Test");
  await label("Input").fill("140");
  await label("Recorded at").fill("2024-03-10T02:25");
  await button("Save entry").click();
  await expect(dialog).toContainText("does not exist");
  await label("Recorded at").fill("2024-03-10T03:25");
  await button("Save entry").click();
  await expect(dialog).toHaveCount(0);
  assert.equal((await get(ep("planner"))).usage[0].data.at, "2024-03-10T07:25:00.000Z");
  await visit("/#automations");
  await button("Add tracker").click();
  await label("Automation name").fill("Local timer");
  await label("Schedule label").fill("Weekly");
  await dialog.locator("input[type=datetime-local]").fill("2030-07-07T06:25");
  await button("Save tracker").click();
  await expect(dialog).toHaveCount(0);
  assert.equal((await get(ep("planner"))).jobs[0].data.next, "2030-07-07T10:25:00.000Z");
  await restart();
  await visit("/#settings");
  await p.getByText("Current time zone · " + zone, { exact: true }).waitFor();
  await button("Workday time zone").click();
  await dialog.getByRole("combobox", { name: "Time zone", exact: true }).selectOption("");
  await Promise.all([p.waitForEvent("load"), button("Apply and reload").click()]);
  await ready();
  await p.getByText("Current time zone · Europe/Amsterdam", { exact: true }).waitFor();
  await visit("/#calendar/" + day);
  await expect(agenda).not.toContainText("Remote meetup");
  await expect(agenda).toContainText("Floating meeting");
  await expect(agenda).toContainText("07:30");
  console.log(
    "Workday time zone, midnight shift, floating and fixed dates, manual inputs, daylight gaps, mobile form, restart, system reset passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
