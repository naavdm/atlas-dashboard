const { run, expect, assert, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(
  async ({ p, visit, button, label, post, get, ep, shot, restart }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const day = await p.evaluate(() => new Date().toLocaleDateString("en-CA").replaceAll("-", ""));
    const file = (summary) => ({
      name: "Studio.ics",
      mimeType: "text/calendar",
      buffer: Buffer.from(
        [
          "BEGIN:VCALENDAR",
          "VERSION:2.0",
          "BEGIN:VEVENT",
          "UID:local",
          "SUMMARY:" + summary,
          "DTSTART;VALUE=DATE:" + day,
          "END:VEVENT",
          "END:VCALENDAR",
        ].join("\r\n"),
      ),
    });
    const api = ep("calendars");
    await visit("/#calendar");
    await button("Calendar settings").click();
    await label("Calendar file").setInputFiles(file("Print review"));
    await label("Calendar name").fill("Studio");
    await button("Import").click();
    await expect(button("Edit Studio")).toBeVisible();
    const [first] = await get(api);
    assert.equal(first.events[0].title, "Print review");
    await button("Edit Studio").click();
    await button("Update from a new file").click();
    await p.setViewportSize({ width: 320, height: 714 });
    const bad = { ...file("Damaged"), buffer: Buffer.from("not a calendar") };
    await label("Calendar file").setInputFiles(bad);
    await button("Replace file").click();
    await expect(p.locator(".cal-dialog [role=alert]")).toHaveText(/ICS format/);
    assert.deepEqual(await get(api), [first]);
    const series = await p.evaluate(() => {
      const now = new Date();
      const last = new Date();
      last.setDate(now.getDate() + 1);
      last.setHours(9, 0, 0, 0);
      return {
        first: now.toLocaleDateString("en-CA").replaceAll("-", ""),
        until: last.toISOString().replaceAll("-", "").replaceAll(":", "").replace(".000", ""),
        at: last.getTime(),
      };
    });
    const timetable = (exclusions = []) => ({
      ...file("Team sync"),
      buffer: Buffer.from(
        [
          "BEGIN:VCALENDAR",
          "VERSION:2.0",
          "BEGIN:VEVENT",
          "UID:meet",
          "SUMMARY:Team sync",
          "DTSTART;TZID=Europe/Amsterdam:" + series.first + "T090000",
          "DURATION:PT1H",
          "RRULE:FREQ=DAILY;UNTIL=" + series.until,
          ...exclusions,
          "END:VEVENT",
          "END:VCALENDAR",
        ].join("\r\n"),
      ),
    });
    // An ambiguous replacement cannot silently discard the previous agenda.
    await label("Calendar file").setInputFiles(timetable(["EXDATE;VALUE=DATE:" + day]));
    await button("Replace file").click();
    await expect(p.locator(".cal-dialog [role=alert]")).toHaveText(/calendar series/);
    assert.deepEqual(await get(api), [first]);
    await label("Calendar file").setInputFiles(file("Plan review"));
    await expect(p.locator(".cal-dialog [role=alert]")).toHaveCount(0);
    assert(await p.locator(".cal-dialog").evaluate((el) => el.clientWidth >= el.scrollWidth - 1));
    const phone = await check(p);
    await shot("replace-phone");
    await button("Replace file").click();
    await expect(p.locator(".cal-source").getByText(/Imported/)).toBeVisible();
    const [second] = await get(api);
    assert.equal(second.events[0].title, "Plan review");
    assert(second.id === first.id && second.importedAt > first.importedAt);
    await post(
      api,
      {
        action: "replace",
        id: first.id,
        provider: "ics",
        name: "Wrong",
        color: "mint",
        expectedRevision: 1,
        source: "https://example.org/fixture",
      },
      403,
    );
    await button("Edit Studio").click();
    await label("Calendar name").fill("Stale edit");
    await post(api, {
      action: "edit",
      id: first.id,
      name: "Studio task",
      expectedRevision: 1,
      visible: true,
      color: "mint",
    });
    await button("Save").click();
    await expect(p.locator(".cal-dialog [role=alert]")).toHaveText(/another window/);
    await restart();
    await p.reload();
    await expect(p.locator(".cal-agenda")).toContainText("Plan review");
    await button("Calendar settings").click();
    await expect(button("Edit Studio task")).toBeVisible();
    const saved = await check(p);
    save("audit.json", { phone, saved });
    await shot("updated");
    // A real UTC recurrence bound is inclusive at the displayed meeting
    // time. Check both the stored list and the downstream task proposal.
    await button("Edit Studio task").click();
    await button("Update from a new file").click();
    await label("Calendar file").setInputFiles(timetable());
    await button("Replace file").click();
    await expect(button("Edit Studio task")).toBeVisible();
    const [active] = await get(api);
    assert.equal(active.events.length, 2);
    assert.equal(active.events[1].start, series.at);
    await p.keyboard.press("Escape");
    await p.setViewportSize({ width: 1280, height: 840 });
    await p.getByRole("link", { name: "Home", exact: true }).click();
    await button("Plan my day").click();
    await button("Plan tomorrow").click();
    await label("Task 1").fill("Read brief");
    await label("Estimate for task 1 in minutes").fill("45");
    await button("Find time").click();
    const review = p.getByRole("dialog", { name: "Find time" });
    await expect(review.getByRole("list", { name: "Proposed time blocks" })).toContainText("10:00–10:45");
    await shot("last-meeting");
    console.log(
      "Isolated preview file replacement, failure preservation, concurrent edit and restart passed.",
    );
  },
  { env: { ATLAS_PREVIEW: "1" } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
