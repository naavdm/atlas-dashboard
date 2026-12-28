const { run, assert, expect } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID: id } = require("node:crypto");

run(
  async ({ p, post, get, ep, visit, button, label, restart, shot, ready, companyId }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(Date.now());
    const titles = [
      "Review pull requests",
      "Ship desktop update",
      "Record a walkthrough",
      "Plan the sprint",
      "Prepare demo",
      "Write release notes",
      "Invite testers",
    ];
    const ids = titles.map(() => id());
    for (const [i, title] of titles.entries()) {
      await post(ep("todos"), {
        action: "create",
        id: ids[i],
        title,
        project: i % 2 ? "Orbit" : "Studio",
        dueDate: i === 3 ? today : null,
        meta: { planned: today, priority: i === 3 ? "urgent" : "normal" },
        requestId: id(),
        expectedRevision: i,
      });
    }
    const before = await get(ep("todos"));
    await visit();
    const open = button("Today’s Top 3"),
      dialog = p.getByRole("dialog", { name: "Today’s Top 3" });
    const pick = (i) => dialog.locator(".top-option").filter({ hasText: titles[i] });
    const panel = p.locator(".tasks-panel");
    const order = async (indexes) =>
      expect(panel.locator(".task-row:has(.top-rank) [role=checkbox]"))
        .toHaveCount(indexes.length)
        .then(async () => {
          const names = await panel
            .locator(".task-row [role=checkbox]")
            .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("aria-label")));
          assert.deepEqual(
            names.slice(0, indexes.length),
            indexes.map((i) => titles[i]),
          );
        });
    await open.click();
    await pick(0).click();
    await p.keyboard.press("Escape");
    assert.deepEqual(await get(ep("todos")), before);
    await open.click();
    await label("Search My Day").fill("walkthrough");
    await pick(2).click();
    await label("Search My Day").fill("");
    await pick(0).click();
    await pick(1).click();
    await expect(pick(3)).toBeDisabled();
    await button("Move up " + titles[0]).click();
    await button("Move up " + titles[1]).press("Enter");
    await shot("priorities");
    assert.deepEqual(await check(p), []);
    for (const width of [320, 390, 768, 1440]) {
      await p.setViewportSize({ width, height: width === 320 ? 568 : width === 390 ? 844 : 940 });
      await p.waitForTimeout(140);
      assert(
        await dialog.evaluate((el) =>
          [el, el.querySelector(".dp-body")].every((x) => x.scrollWidth <= x.clientWidth + 1),
        ),
        "overflow " + width,
      );
      if (width === 390) await shot("phone");
    }
    await button("Save priorities").click();
    await expect(dialog).toHaveCount(0);
    await order([0, 1, 2]);
    const stored = await get(ep("todos"));
    assert.deepEqual(stored.items, before.items);
    assert.deepEqual(stored.topThree.ids, ids.slice(0, 3));
    await restart();
    await p.reload();
    await ready();
    await order([0, 1, 2]);
    await panel.locator("[data-view=day]").click();
    await order([0, 1, 2]);
    await shot("home");
    await button("Track time for " + titles[0]).click();
    await expect(p.getByRole("textbox", { name: "Activity", exact: true })).toHaveValue(titles[0]);
    await shot("start");
    await p
      .getByRole("dialog", { name: "Start tracking time" })
      .getByRole("button", { name: "Start", exact: true })
      .click();
    const watch = p.getByRole("dialog", { name: "Stopwatch" });
    await expect(watch).toContainText("Running");
    await watch.getByRole("button", { name: "Pause tracking" }).click();
    await expect(watch).toContainText("Paused");
    await p.keyboard.press("Escape");
    await button("Track time for " + titles[1]).click();
    await expect(watch).toContainText("Finish the current activity");
    await expect(watch).toContainText(titles[0]);
    const tracked = await p.evaluate(
      (k) => JSON.parse(localStorage.getItem("atlas.elapsed:" + k)),
      companyId,
    );
    assert.equal(tracked.taskId, ids[0]);
    assert.equal(tracked.project, "Studio");
    await p.keyboard.press("Escape");
    await panel.getByRole("checkbox", { name: titles[1] }).click();
    await order([0, 2]);
    await visit("/#tasks");
    await button("My Day").click();
    await expect(p.locator(".st-task .top-rank")).toHaveCount(2);
    await button("Edit " + titles[0]).click();
    await shot("edit");
    await p.keyboard.press("Escape");
    await p.setViewportSize({ width: 320, height: 640 });
    await open.tap();
    await button("Clear picks").tap();
    await pick(5).tap();
    await post(ep("todos"), {
      action: "complete",
      done: true,
      id: ids[5],
      expectedRevision: (await get(ep("todos"))).revision,
      requestId: id(),
    });
    await button("Save priorities").tap();
    await button("Reload picks").tap();
    await expect(dialog).toContainText("2 of 3 selected");
    await button("Clear picks").tap();
    await button("Save priorities").tap();
    await expect(dialog).toHaveCount(0);
    assert.equal((await get(ep("todos"))).topThree, undefined);
    await visit();
    await button("Plan my day").tap();
    await p.getByRole("dialog").getByRole("button", { name: "Today’s Top 3" }).tap();
    await expect(dialog).toBeVisible();
    await pick(0).tap();
    await button("Save priorities").tap();
    await expect(dialog).toHaveCount(0);
    await p.keyboard.press("Escape");
    await order([0]);
    console.log(
      "Pick, reorder, keyboard, touch, restart, local timer protection, completion, conflict, clearing, three entry points, widths and axe passed.",
    );
  },
  { touch: true },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
