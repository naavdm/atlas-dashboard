const { run, expect, assert, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(
  async ({ p, post, ep, label, button, visit, shot, get, ready, restart }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const [day, far] = await p.evaluate(() =>
      [1, 64].map((n) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA")),
    );
    const date = day.replaceAll("-", "");
    const source = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Atlas//Fixture//EN",
      "BEGIN:VEVENT",
      "UID:1",
      "SUMMARY:Design meeting",
      "DTSTART:" + date + "T090000",
      "DTEND:" + date + "T100000",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const [feed] = await post(ep("calendars"), {
      action: "add",
      name: "Team export",
      provider: "file",
      source,
      color: "blue",
    });
    assert.equal(feed.events[0].floating, true);
    await visit("/#tasks");
    await p.keyboard.press("Shift+t");
    await label("Task title").fill("Draft brief");
    await button("Schedule work").click();
    const pick = p.getByRole("dialog", { name: "Schedule work" });
    await pick.getByRole("button", { name: "Tomorrow", exact: true }).click();
    await expect(label("Start time")).toHaveValue("10:00");
    await label("Start time").fill("09:15");
    await expect(pick).toContainText("Overlaps Design meeting");
    await label("Work date").fill(far);
    await expect(pick).toContainText("outside the imported dates");
    await expect(label("Start time")).toHaveValue("");
    await expect(pick.getByText("Suggested times")).toHaveCount(0);
    await label("Start time").fill("09:15");
    await expect(button("Use time")).toBeDisabled();
    await label("I checked availability for this time").check();
    await expect(button("Use time")).toBeEnabled();
    await label("Start time").fill("10:00");
    await expect(button("Use time")).toBeDisabled();
    const audit = {};
    for (const [w, h] of [
      [1440, 940],
      [390, 844],
      [320, 700],
    ]) {
      await p.setViewportSize({ width: w, height: h });
      await expect(button("Use time")).toBeInViewport();
      await expect(label("I checked availability for this time")).toBeInViewport();
      audit[w] = await check(p);
      await shot("limited-" + w);
    }
    save("audit.json", audit);
    await label("I checked availability for this time").check();
    await button("Use time").click();
    await button("Create task").click();
    await expect.poll(async () => (await get(ep("todos"))).items[0]?.meta?.block?.day).toBe(far);
    await restart();
    await visit("/#calendar/" + far);
    await expect(p.locator(".st-page")).toContainText("Limited calendar data");
    await expect(p.locator(".cal-agenda")).toContainText("Draft brief");
    await post(ep("calendars"), {
      action: "edit",
      id: feed.id,
      name: feed.name,
      color: feed.color,
      visible: false,
    });
    await p.reload();
    await ready();
    await expect(p.locator(".cal-agenda")).toContainText("Draft brief");
    await expect(p.locator(".st-page")).not.toContainText("Limited calendar data");
    console.log(
      "New York wall time across server, partial coverage, explicit manual scheduling, restart and visibility passed.",
    );
  },
  { timezoneId: "America/New_York" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
