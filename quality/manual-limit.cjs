const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(
  async ({ p, visit, button, label, ep, get, shot, restart, ready }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    let live = 0;
    p.on("request", (r) => {
      if (/owner\/(claude-)?quota\//.test(r.url())) live++;
    });
    await visit("/#usage");
    const date = (mins) => new Date(Date.now() + mins * 60000).toISOString().slice(0, 16);
    const card = p.locator("section.aq");
    const set = (name, v) => p.getByRole("dialog").getByLabel(name, { exact: true }).fill(String(v));
    const modal = p.getByRole("dialog");
    const submit = async (name = "Save reading") => {
      await button(name).click();
      await modal.waitFor({ state: "detached" });
    };
    await p.locator(".usage-tools > summary").click();
    await button("Manual allowance").click();
    await set("Plan or provider", "Studio plan");
    await set("Remaining (%)", "32.5");
    await set("Measured at", date(-180));
    await set("Resets at", date(-200));
    await button("Save reading").click();
    await expect(modal.getByRole("alert")).toContainText("reset must follow");
    await set("Resets at", date(-120));
    await modal.getByRole("checkbox").check();
    await p.setViewportSize({ width: 320, height: 680 });
    assert.deepEqual(await check(p), []);
    assert(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
    await submit();
    await expect(card).toContainText("Window ended");
    await expect(card.locator(".aq-value")).toHaveCount(0);
    await button("Log reading").click();
    await set("Remaining (%)", 89);
    await set("Resets at", date(6 * 1440));
    await p.setViewportSize({ width: 390, height: 844 });
    assert.deepEqual(await check(p), []);
    await shot("record");
    await submit();
    await expect(card.locator(".aq-value")).toContainText("89%");
    await expect(card).toContainText("Manual");
    await expect(card.locator(".aq-trend")).toBeVisible();
    await card.locator("summary").click();
    await expect(card.locator("details")).toContainText("32.5% left");
    await card.getByRole("button", { name: "Edit", exact: true }).click();
    await set("Remaining (%)", "88.5");
    await modal.getByRole("checkbox").first().uncheck();
    await button("Save correction").click();
    await expect(modal.getByRole("alert")).toContainText("Confirm");
    await modal.getByRole("checkbox").first().check();
    await submit("Save correction");
    await expect(card.locator(".aq-value")).toContainText("88.5%");
    await card.scrollIntoViewIfNeeded();
    await shot("history");
    await restart();
    await p.reload();
    await ready();
    await visit("/#home");
    await expect(card).toContainText("Studio plan");
    await expect(card.locator(".aq-value")).toContainText("88.5%");
    await p.setViewportSize({ width: 1440, height: 940 });
    await card.scrollIntoViewIfNeeded();
    assert.deepEqual(await check(p), []);
    await shot("home");
    const plan = await get(ep("planner"));
    assert.equal(plan.usage.length, 0);
    assert.equal(plan.allowances[0].data.points.length, 2);
    await card.getByRole("button", { name: "Edit", exact: true }).click();
    await button("Delete").click();
    await button("Confirm delete").click();
    await expect(card).not.toContainText("Studio plan");
    assert.equal((await get(ep("planner"))).allowances.length, 0);
    assert.equal(live, 0);
    console.log(
      "Expired, recorded, revised and removed personal limits separately from provider readings. No quota request.",
    );
  },
  { timezoneId: "UTC" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
