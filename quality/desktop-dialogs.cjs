const { run, assert, expect, save } = require("./harness.cjs");
const { populate } = require("./populated.cjs");
const { desktopSizes } = require("./review-screens.cjs");
run(async (ctx) => {
  const { p, button, shot, visit } = ctx;
  await populate(ctx);
  const sizes = {};
  async function inspect(name, trigger, wide = false) {
    await trigger.click();
    const modal = p.locator("dialog[open]").last();
    await expect(modal).toBeVisible();
    await p.evaluate(() => document.fonts.ready);
    for (const [width, height] of desktopSizes) {
      await p.setViewportSize({ width, height });
      await p.waitForTimeout(120);
      const measured = await modal.evaluate((e) => {
        const r = e.getBoundingClientRect();
        return {
          width: Math.round(r.width),
          height: Math.round(r.height),
          fits: r.top >= -1 && r.bottom <= innerHeight + 1 && e.scrollWidth <= e.clientWidth + 1,
        };
      });
      sizes[name + "-" + width] = measured;
      save("widths.json", sizes);
      assert(measured.fits && measured.width >= (wide ? 800 : 640), name + " " + JSON.stringify(measured));
    }
    await shot(name);
    await p.keyboard.press("Escape");
    await expect(p.locator("dialog[open]")).toHaveCount(0);
  }
  await inspect("deadlines", button("Manage deadlines"));
  await inspect("calendar", button("Calendar settings"));
  await inspect("twin", button("Digital Twin settings"));
  await inspect("project", p.locator(".pr-cards .pr-card").first(), true);
  await visit("/#settings/display");
  await p.getByRole("radio", { name: "Ion", exact: true }).check();
  await p.getByRole("combobox", { name: "Text size", exact: true }).selectOption("large");
  await visit("/");
  await inspect("planner-ion", button("Plan my day"), true);
  await button("Plan my day").click();
  await button("Review today").click();
  const review = p.getByRole("dialog", { name: "Review today" });
  await expect(review).toBeVisible();
  for (const [width, height] of desktopSizes) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(140);
    assert(
      await review.evaluate((e) =>
        [e, ...e.querySelectorAll(".dp-body,.dr-columns > div")].every(
          (n) => n.scrollWidth <= n.clientWidth + 1,
        ),
      ),
    );
    if (width === 1850) await shot("review-ion-large");
  }
  console.log(
    "Desktop widths and overflow passed on four layouts for Home dialogs, planner and large-text Ion review.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
