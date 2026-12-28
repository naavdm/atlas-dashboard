const { run, expect, assert, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID: uuid } = require("node:crypto");
run(
  async ({ p, visit, button, label, get, post, ep, shot }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const day = await p.evaluate(() => {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      return d.toLocaleDateString("en-CA");
    });
    const items = Array.from({ length: 1000 }, (_, i) => ({
      id: uuid(),
      title: "Agenda task " + (i + 1),
      project: "Build " + (i % 40),
      dueDate: day,
      meta: i === 999 ? { block: { day, from: "09:00", until: "10:00" } } : i === 0 ? { minutes: 45 } : {},
      completedAt: null,
      createdAt: "2025-01-02T03:04:05Z",
    }));
    await post(ep("task-transfer"), { action: "transfer", requestId: uuid(), expectedRevision: 0, items });
    await visit();
    const agenda = p.locator(".cal-agenda");
    const picker = agenda.getByRole("combobox", { name: /Agenda entries for/ });
    await expect(picker.locator("option")).toHaveCount(40);
    await expect(agenda.locator(".cal-local")).toHaveCount(25);
    await expect(agenda).not.toContainText("Agenda task 1000");
    assert(await agenda.evaluate((el) => el.querySelectorAll("*").length < 400));
    await button("Plan my day").click();
    await button("Plan tomorrow").click();
    await button("Find time").click();
    const review = p.getByRole("dialog", { name: "Find time" });
    // The actual 09:00 reservation is on page 40. Proposals still use the full day.
    await expect(review.getByRole("list", { name: "Proposed time blocks" })).toContainText("10:00–10:45");
    await expect(review).toContainText("No new block · 999");
    await label("Filter unscheduled tasks").fill("Agenda task 1000");
    await expect(review.getByRole("list", { name: "Unscheduled tasks" })).toContainText("Already reserved");
    await button("Back").click();
    await p.keyboard.press("Escape");
    await expect(p.getByRole("dialog")).toHaveCount(0);
    assert.equal((await get(ep("todos"))).revision, 1);
    await expect(picker).toHaveValue("0");
    await button("Show next entries").click();
    await expect(picker).toHaveValue("1");
    await expect(picker).toBeFocused();
    await picker.selectOption("39");
    await expect(agenda).toContainText("Agenda task 1000");
    await agenda.getByRole("button", { name: "Previous entries" }).press("Enter");
    await expect(picker).toHaveValue("38");
    await agenda.getByRole("button", { name: "Next entries", exact: true }).tap();
    await expect(picker).toHaveValue("39");
    await expect(agenda.getByRole("button", { name: "Next entries", exact: true })).toBeDisabled();
    await expect(
      agenda.getByRole("checkbox", { name: "Complete Agenda task 1000", exact: true }),
    ).toHaveCount(1);
    await button("Back to page selector").click();
    await expect(picker).toBeFocused();
    await shot("home-pages");
    await visit("/#calendar/" + day);
    await expect(picker).toHaveValue("0");
    await picker.selectOption("39");
    await expect(agenda.locator(".cal-local")).toHaveCount(25);
    const audits = {};
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [1440, 940],
    ]) {
      await p.setViewportSize({ width, height });
      await picker.scrollIntoViewIfNeeded();
      assert(await agenda.evaluate((el) => el.scrollWidth - el.clientWidth < 2), "Agenda overflow " + width);
      audits[width] = await check(p);
      await shot("last-page-" + width);
    }
    save("audit.json", audits);
    await agenda.getByRole("checkbox", { name: "Complete Agenda task 1000", exact: true }).click();
    await expect(agenda.locator(".cal-local")).toHaveCount(24);
    await expect(p.getByRole("dialog")).toHaveCount(0);
    const saved = await get(ep("todos"));
    assert.equal(saved.revision, 2);
    assert.deepEqual(
      saved.items.filter((t) => t.completedAt).map((t) => t.id),
      [items[999].id],
    );
    assert.deepEqual(
      Object.values(audits)
        .flat()
        .filter((x) => ["serious", "critical"].includes(x.impact)),
      [],
    );
    console.log(
      "1,000 agenda entries · keyboard, touch, final page, full availability and direct completion passed",
    );
  },
  { touch: true, viewport: { width: 390, height: 844 } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
