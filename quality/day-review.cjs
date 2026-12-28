const { desktop, desktopSizes } = require("./review-screens.cjs");
const { run, assert, expect } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
const { check } = require("./audit.cjs");

run(
  async ({ p, visit, button, post, get, ep, shot, restart, ready }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(Date.now());
    const shift = (n) => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);
    const tomorrow = shift(1);
    const write = async (kind, body) =>
      post(ep(kind), {
        expectedRevision: (await get(ep(kind))).revision,
        requestId: id(),
        ...body,
      });
    const task = async (title, meta, dueDate = null, extra = {}) => {
      const key = id();
      await write("todos", { action: "create", title, project: "", id: key, meta, dueDate, ...extra });
      return key;
    };
    const planner = (change) => write("planner", { change });
    const finished = await task("Review pull requests", {});
    await write("todos", { action: "complete", id: finished, done: true });
    const docs = await task(
      "Write release notes",
      { planned: today, minutes: 45, priority: "high" },
      shift(4),
    );
    const alert = await task(
      "Check deployment",
      { block: { day: today, from: "11:00", until: "11:30" }, time: "16:00" },
      today,
      { external: { kind: "github", key: "github:demo/atlas/31" } },
    );
    await task("Send feedback", { planned: today });
    await task("Schedule interviews", { planned: tomorrow }, today);
    await task("Prepare roadmap", { planned: shift(5) }, today);
    await task("Backlog only", {});
    for (const [title, result] of [
      ["Morning walk", "done"],
      ["Read", "skip"],
      ["Journal", null],
    ]) {
      const key = id();
      await planner({
        action: "routines",
        data: {
          id: key,
          title,
          description: "",
          color: "mint",
          time: null,
          archived: false,
          start: today,
          schedule: { unit: "day", every: 1 },
        },
      });
      if (result) await planner({ action: "check", id: key, day: today, result });
    }
    await planner({
      action: "events",
      data: {
        id: id(),
        title: "Design review",
        day: tomorrow,
        color: "iris",
        project: "",
        location: "Studio",
        from: "09:30",
        until: "10:00",
        ends: null,
        repeat: null,
      },
    });
    const before = await get(ep("todos"));
    const routineState = await get(ep("planner"));
    const review = p.getByRole("dialog", { name: "Review today" });
    const pick = (name) => review.getByRole("checkbox", { name });
    await visit();
    await button("Plan my day").click();
    await button("Review today").click();
    await expect(review).toContainText("1 completed");
    await expect(review).toContainText("5 unfinished");
    await expect(review).toContainText("Design review");
    await expect(review).toContainText("09:30–10:00");
    await expect(review).not.toContainText("Backlog only");
    await expect(pick(/Schedule interviews|Prepare roadmap/)).toHaveCount(0);
    await expect(button("Carry forward")).toBeDisabled();
    await review.locator("summary").filter({ hasText: "Completed today" }).click();
    await expect(review.getByText("Review pull requests")).toBeVisible();
    await review.locator("summary").filter({ hasText: "Routines" }).click();
    await expect(review).toContainText("1 of 3 done");
    await expect(review.getByText("Skipped", { exact: true })).toBeVisible();
    await expect(review.getByText("Open", { exact: true })).toBeVisible();
    await shot("recap");
    await p.keyboard.press("Escape");
    await expect(review).toHaveCount(0);
    await button("Review today").click();
    await pick(/Write release/).check();
    await review.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.deepEqual(await get(ep("todos")), before);
    await button("Review today").click();
    await pick(/Write release/).check();
    await pick(/Check deployment/).check();
    await shot("review");
    assert.deepEqual(await check(p), []);
    for (const [width, height] of desktop ? desktopSizes : [
      [320, 568],
      [390, 844],
      [768, 1024],
      [1440, 940],
    ]) {
      await p.setViewportSize({ width, height });
      await p.waitForTimeout(140);
      assert(
        await review.evaluate((el) =>
          [el, el.querySelector(".dp-body")].every((x) => x.scrollWidth <= x.clientWidth + 1),
        ),
        "overflow " + width,
      );
      if (width === (desktop ? 1850 : 390)) {
        await shot(desktop ? "tv" : "phone");
        assert.deepEqual(await check(p), []);
      }
    }
    const calls = [];
    await p.route("**/todos/*", async (r) => {
      if (r.request().method() !== "POST") return r.continue();
      calls.push(r.request().postDataJSON());
      if (calls.length === 1) assert.equal((await r.fetch()).status(), 200);
      if (calls.length <= 2) return r.abort();
      return r.continue();
    });
    await button("Carry forward · 2").click();
    await button("Retry original save").click();
    await expect(review).toContainText("2 tasks planned for");
    await expect(review).toContainText("Write release notes");
    await shot("retry-confirmed");
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[0], calls[1]);
    assert.deepEqual(calls[0], calls[2]);
    assert.equal(calls[0].action, "planDay");
    await button("Done").click();
    await p.keyboard.press("Escape");
    await restart();
    await visit("/#tasks");
    await button("My Day").click();
    const after = await get(ep("todos"));
    assert.equal(after.revision, before.revision + 1);
    for (const t of before.items) if ([docs, alert].includes(t.id)) t.meta.planned = tomorrow;
    assert.deepEqual(after.items, before.items);
    assert.deepEqual(await get(ep("planner")), routineState);
    await button("Review today").click();
    await expect(pick(/Check deployment/)).toHaveCount(0);
    await expect(review).toContainText("Already planned for tomorrow");
    await pick(/Send feedback/).check();
    const competing = await task("Another window", { planned: today });
    await button("Carry forward · 1").click();
    await button("Review again").click();
    await expect(pick(/Another window/)).not.toBeChecked();
    const current = await get(ep("todos"));
    assert(current.items.some((t) => t.id === competing));
    assert.equal(current.items.find((t) => t.title === "Send feedback").meta.planned, today);
    await p.keyboard.press("Escape");
    await p.setViewportSize(desktop ? { width: 1366, height: 768 } : { width: 320, height: 640 });
    await button("Review today").tap();
    await pick(/Send feedback/).tap();
    await button("Carry forward · 1").tap();
    await expect(review).toContainText("1 task planned for");
    await shot("saved");
    await review.getByRole("button", { name: "Done", exact: true }).tap();
    await p.reload();
    await ready();
    console.log(
      "Review, routines, calendar, protected plans, cancellation, retry, conflict, restart, local copies, touch and axe passed.",
    );
  },
  { touch: true },
)
  .then(() =>
    run(
      async ({ p, visit, button, post, get, ep, shot }) => {
        const review = p.getByRole("dialog", { name: "Review today" });
        await p.route("**/calendars/*", (r) => r.fulfill({ status: 503, json: { error: "Offline" } }));
        await visit();
        await button("Plan my day").click();
        await button("Review today").click();
        await expect(review).toContainText("My Day is clear");
        await expect(review).toContainText("No routines scheduled");
        await expect(button("Retry agenda")).toBeVisible();
        await expect(review).not.toContainText("No items on your visible calendars");
        await p.unroute("**/calendars/*");
        await button("Retry agenda").click();
        await expect(review).toContainText("No items on your visible calendars");
        await expect(review.getByRole("checkbox")).toHaveCount(0);
        await shot("empty");
        const key = id();
        await post(ep("todos"), {
          action: "create",
          id: key,
          expectedRevision: 0,
          requestId: id(),
          project: "",
          title: "Finish the year",
          dueDate: null,
          meta: { planned: "2026-12-31" },
        });
        await p.clock.setFixedTime(new Date("2026-12-31T22:59:55Z"));
        await visit();
        await button("Plan my day").click();
        await button("Review today").click();
        await review.getByRole("checkbox", { name: /Finish the year/ }).check();
        await p.clock.setFixedTime(new Date("2026-12-31T23:00:02Z"));
        await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
        await expect(button("Review again")).toBeVisible();
        await button("Review again").click();
        await expect(review).toContainText("My Day is clear");
        assert.equal((await get(ep("todos"))).revision, 1);
        console.log("Empty review, unavailable calendar, recovery and local midnight passed.");
      },
      { starter: "focus" },
    ),
  )
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
