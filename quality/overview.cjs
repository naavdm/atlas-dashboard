const { run, expect, assert } = require("./harness.cjs");
const { populate } = require("./populated.cjs");
const { check } = require("./audit.cjs");
run(
  async (ctx) => {
    const { p, visit, shot, button, label } = ctx;
    await p.addInitScript({ path: require.resolve("axe-core") });
    await populate(ctx);
    for (const page of ["projects", "usage"]) {
      const usage = page === "usage";
      await visit("/#" + page);
      await p
        .locator(usage ? ".usage-charts" : "button.portfolio-line")
        .first()
        .waitFor();
      await p.evaluate(() => document.fonts.ready);
      const trigger = p.locator(".usage-tools > summary");
      for (const width of [320, 390, 490, 568, 768, 1024, 1366, 1850, 2515]) {
        await p.setViewportSize({ width, height: width < 600 ? 844 : 900 });
        await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const overflow = await p.locator("main").evaluate((el) => el.scrollWidth - el.clientWidth);
        assert(overflow <= 1, page + " overflow " + overflow + " at " + width);
        if (width === 390 || width === 1366) {
          await p.locator("h1").click();
          await shot(page + "-" + width);
          assert.deepEqual(await check(p), []);
        }
        if (usage) {
          await trigger.focus();
          await trigger.press("Enter");
          await expect(button("Project rules")).toBeVisible();
          const box = await p.locator(".usage-actions").boundingBox();
          assert(box.x >= 0 && box.x + box.width <= width, "Tools bounds at " + width);
          await p.keyboard.press("Tab");
          await expect(button("Connect")).toBeFocused();
          await p.keyboard.press("Escape");
          await expect(trigger).toBeFocused();
          await expect(button("Project rules")).toBeHidden();
        }
      }
      await p.setViewportSize({ width: 1366, height: 900 });
      if (usage) {
        await trigger.click();
        await expect(button("Connect")).toBeVisible();
        await p.locator("h1").click();
        await expect(button("Connect")).toBeHidden();
        await p.locator(".usage-analysis > summary").click();
        await expect(label("Recorded weekday and hour")).toBeVisible();
        await expect(p.getByRole("heading", { name: "Cost basis" })).toBeVisible();
        await expect(p.getByRole("heading", { name: "Counters" })).toBeVisible();
        // The populated records carry estimates and unpriced subscriptions.
        // Zero known charges cannot be assigned a percentage of spending.
        await label("Usage metric").selectOption("cost");
        await expect(p.locator(".st-rank").first()).toContainText(/0 of \d+ reported/);
        await expect(p.locator(".usage-share")).toHaveCount(0);
        await label("Usage metric").selectOption("estimate");
        await expect(p.locator(".usage-share").first()).toHaveText(/%/);
      } else {
        await label("Search projects").fill("Orbit");
        await button("Gallery").click();
        await expect(p.locator(".st-cover-btn")).toHaveCount(1);
        await button("Overview").click();
        await expect(p.locator("button.portfolio-line")).toHaveCount(1);
        await button("Track Orbit SDK").click();
        await expect(button("Edit project")).toBeVisible();
        await shot("tracker");
      }
    }
    console.log(
      "Projects and usage, 9 widths, keyboard, menu bounds, filters, charts and accessibility passed.",
    );
  },
  { starter: "developer" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
