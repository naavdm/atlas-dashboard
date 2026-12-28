const { run, assert, expect } = require("./harness.cjs");
const { randomUUID: uuid } = require("node:crypto");

run(
  async ({ p, visit, button, label, post, get, ep, shot, restart, companyId }) => {
    const before = "2025-10-25",
      day = "2025-10-26",
      after = "2025-10-27";
    const path = ep("planner"),
      read = () => get(path);
    const write = async (change) =>
      post(path, { expectedRevision: (await read()).revision, requestId: uuid(), change });
    const base = { id: uuid(), color: "ocean", archived: false, description: "", title: "Hydrate" };
    const routine = { ...base, time: null, start: "2025-09-01", schedule: { unit: "day", every: 1 } };
    const manual = {
      ...base,
      id: uuid(),
      title: "Pages",
      target: 60,
      due: null,
      source: "manual",
      project: "",
      routine: null,
      parent: null,
      unit: "pages",
    };
    const habit = {
      ...manual,
      id: uuid(),
      title: "Hydration",
      source: "habit",
      unit: "checks",
      routine: routine.id,
      target: 4,
    };
    const hours = {
      ...manual,
      id: uuid(),
      title: "Deep work",
      source: "linkedTime",
      unit: "hours",
      target: 1,
      start: day,
    };
    const checks = button("Check Hydrate"),
      history = button("History and notes for Hydrate");
    const dialog = p.getByRole("dialog"),
      metrics = p.locator(".st-metrics").first();
    const combo = (name) => p.getByRole("combobox", { name, exact: true });
    const tick = async (iso) => {
      await p.clock.setFixedTime(new Date(iso));
      await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    };
    const zone = async (timeZone) => {
      await p.evaluate(({ key, timeZone }) => localStorage.setItem(key, JSON.stringify({ timeZone })), {
        key: "atlas.studio.v1:" + companyId,
        timeZone,
      });
      await p.goto("about:blank");
      await restart();
    };
    await write({ action: "routines", data: routine });
    await write({ action: "check", id: routine.id, day: before, result: "done" });
    await write({ action: "check", id: routine.id, day: "2025-09-10", result: "skip" });
    for (const g of [manual, habit, hours]) await write({ action: "goals", data: g });
    await write({ action: "progress", id: manual.id, day: before, value: 12 });
    const from = Date.parse("2025-10-26T00:15:00Z");
    const first = {
      id: uuid(),
      at: new Date(from).toISOString(),
      minutes: 60,
      project: "",
      title: "Measured session",
      kind: "timer",
      blocks: [{ from, until: from + 3599800 }],
      routineId: routine.id,
      goalId: hours.id,
    };
    await write({ action: "time", data: first });

    // Keep the dashboard open overnight. An untouched form follows the new day,
    // but a typed reading and a history correction keep their intended dates.
    await tick("2025-10-25T21:59:00Z");
    await visit("/#goals/" + manual.id);
    const date = label("Measurement date"),
      recorded = label("Recorded total (pages)");
    await expect(date).toHaveValue(before);
    await tick("2025-10-26T19:00:00Z");
    await expect(date).toHaveValue(day);
    await recorded.fill("25");
    // A slow response must not erase a newer edit or send focus to the start.
    let release, persisted;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    const hold = async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      persisted = response.status();
      await pending;
      await route.fulfill({ response });
    };
    await p.route("**" + path, hold);
    try {
      await button("Record progress").press("Enter");
      await expect.poll(() => persisted).toBe(200);
      await expect(recorded).not.toBeEditable();
      await expect(date).not.toBeEditable();
      await expect(recorded).toBeFocused();
    } finally {
      release();
    }
    await expect(recorded).toHaveValue("");
    await p.unroute("**" + path, hold);
    await expect(recorded).toBeEditable();
    await expect(metrics).toContainText("25 pages");
    assert.deepEqual((await read()).progress.map((r) => [r.day, r.value]).sort(), [
      [before, 12],
      [day, 25],
    ]);

    // The new schedule affects streaks, not the saved history or its linked goal.
    await visit("/#routines/" + routine.id);
    await history.press("Enter");
    await button("Edit routine").press("Enter");
    await label("Start date").fill(day);
    await button("Save routine").press("Enter");
    await expect(dialog).toHaveCount(0);
    await p.locator("summary[aria-label='28-day overview']").press("Enter");
    await expect(p.locator(".routine-totals")).toContainText("1 check-in");
    await expect(p.locator(".routine-range")).toContainText("1 done · 0 skipped · 59m 59s logged");
    await expect(p.locator(".routine-detail")).toContainText("Saved days outside this schedule · 1");
    await checks.press("Enter");
    await expect(checks).toHaveAttribute("aria-pressed", "true");
    await expect(checks).toBeFocused();
    await button("Previous 28 days").press("Enter");
    await expect(label("History through")).toBeFocused();
    await button("Show today’s history").press("Enter");
    await expect(label("History through")).toBeFocused();
    await expect(p.locator(".routine-totals")).toContainText("2 check-ins");
    await shot("rescheduled");
    await visit("/#goals/" + habit.id);
    await expect(metrics).toContainText("50%");
    await visit("/#goals/" + hours.id);
    await expect(metrics).toContainText("59m 59s");
    await expect(metrics).toContainText("99%");

    // Mobile touch. Both local 02:15 occurrences must be usable and distinguishable.
    await p.setViewportSize({ width: 390, height: 844 });
    await visit("/#time");
    await expect(p.locator("#main-content")).toContainText("This week · 59m 59s");
    await button("Log time").tap();
    await label("Activity").fill("Second interval");
    await dialog.locator("summary").filter({ hasText: "Link to work" }).tap();
    await combo("Linked goal").selectOption(hours.id);
    await combo("Linked routine").selectOption(routine.id);
    await label("Start time").fill("02:15");
    const choice = combo("Repeated start time");
    await expect(choice).toHaveValue("");
    await expect(choice).toContainText("First 02:15 (UTC+02:00)");
    await expect(choice).toContainText("Second 02:15 (UTC+01:00)");
    await button("Save entry").tap();
    await expect(dialog).toBeVisible();
    assert.equal((await read()).time.length, 1);
    await choice.selectOption({ label: "Second 02:15 (UTC+01:00)" });
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await shot("choose-clock");
    await button("Save entry").tap();
    await expect(dialog).toHaveCount(0);
    const row = (title) => p.locator("button.st-row").filter({ hasText: title });
    await expect(row(first.title)).toContainText("UTC+02:00");
    await expect(row("Second interval")).toContainText("UTC+01:00");
    await expect(p.locator("#main-content")).toContainText("This week · 1h 29m 59s");
    await row("Second interval").tap();
    await expect(choice).toHaveValue(String(from + 3600000));
    await label("Activity").fill("Renamed interval");
    await button("Save entry").tap();
    await expect(dialog).toHaveCount(0);
    const second = (await read()).time.find((r) => r.data.title === "Renamed interval").data;
    assert.equal(second.blocks[0].from, from + 3600000);
    assert.equal(second.routineId, routine.id);
    assert.equal(second.goalId, hours.id);
    await row(first.title).tap();
    await label("Day").fill("2025-03-30");
    await expect(choice).toHaveCount(0);
    await button("Save entry").tap();
    await expect(dialog).toContainText("Choose a valid local start");
    await button("Close dialog").tap();
    assert.deepEqual((await read()).time.find((r) => r.data.id === first.id).data, first);

    await visit("/#goals/" + manual.id);
    await recorded.fill("29");
    await tick("2025-10-27T00:20:00Z");
    await expect(date).toHaveAttribute("max", after);
    await expect(date).toHaveValue(day);
    await button("Update measurement").tap();
    await expect(recorded).toHaveValue("");
    await expect(date).toHaveValue(after);
    await date.fill(before);
    await tick("2025-10-28T15:00:00Z");
    await expect(date).toHaveAttribute("max", "2025-10-28");
    await expect(date).toHaveValue(before);
    assert.deepEqual((await read()).progress.map((r) => [r.day, r.value]).sort(), [
      [before, 12],
      [day, 29],
    ]);

    // Both intervals land on Oct 25 in New York. The goal starts on Oct 26.
    // Local calendar check-ins and manually selected dates retain their civil day.
    const snapshot = await read();
    await zone("America/New_York");
    await visit("/#goals/" + hours.id);
    await expect(metrics).toContainText("0m");
    await visit("/#goals/" + habit.id);
    await expect(metrics).toContainText("50%");
    await visit("/#time");
    await expect(row(first.title)).toContainText("20:15");
    await expect(row(second.title)).toContainText("21:15");
    await zone("Europe/Amsterdam");
    await visit("/#goals/" + hours.id);
    await expect(metrics).toContainText("1h 29m 59s");
    await expect(metrics).toContainText("150%");
    assert.deepEqual(await read(), snapshot);

    // An old check turns into a disabled date after removal. Keep focus in its routine.
    await visit("/#routines/" + routine.id);
    await history.press("Enter");
    await p
      .locator(".routine-calendar")
      .getByRole("button", { name: "Hydrate " + before + " Done" })
      .press("Enter");
    await button("Clear check").press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(history).toBeFocused();
    await visit("/#goals/" + habit.id);
    await expect(metrics).toContainText("25%");
    await visit("/#goals/" + manual.id);
    await date.fill(before);
    await button("Remove selected measurement").press("Enter");
    await expect(button("Record progress")).toBeVisible();
    await expect(recorded).toBeFocused();
    assert.deepEqual((await read()).progress, [{ id: manual.id, day, value: 29 }]);
    console.log(
      "Midnight, draft dates, keyboard, touch, rescheduling, DST, exact time, linked goals and two restarts passed.",
    );
  },
  { starter: "developer", touch: true, timezoneId: "Europe/Amsterdam" },
);
