const { run, expect, assert } = require("./harness.cjs");
const { populate } = require("./populated.cjs");
const { check } = require("./audit.cjs");
run(
  async (ctx) => {
    const { p, label, button, shot, visit } = ctx;
    await p.addInitScript({ path: require.resolve("axe-core") });
    await populate(ctx);
    await p.setViewportSize({ width: 384, height: 718 });
    await visit("/#usage");
    const range = label("Usage date range");
    await expect(range).toBeInViewport();
    await expect(label("Additional periods")).toBeHidden();
    await expect(range.locator("option")).toHaveCount(10);
    const stamp = async () => {
      await p.evaluate(() => document.fonts.ready);
      await expect(button("Filters")).toBeInViewport();
      await expect(label("Find usage")).toBeInViewport();
      assert(
        await p
          .locator(".usage-controls")
          .evaluate((el) => el.clientHeight < 125 && el.scrollWidth <= el.clientWidth + 1),
      );
    };
    await stamp();
    await shot("compact");
    await range.selectOption("custom");
    await expect(label("From")).toBeVisible();
    await expect(label("Through")).toBeVisible();
    await p.setViewportSize({ width: 1440, height: 940 });
    await expect(range).toBeHidden();
    await expect(label("Additional periods")).toHaveValue("custom");
    await button("Yesterday").click();
    await p.setViewportSize({ width: 320, height: 640 });
    await expect(range).toHaveValue("yesterday");
    await expect(label("From")).toHaveCount(0);
    await stamp();
    await button("Filters").click();
    await expect(p.getByRole("dialog")).toBeVisible();
    await expect(button("Apply filters")).toBeInViewport({ ratio: 0.99 });
    await label("Only activity in quiet hours").check();
    await label("Ends").fill(await label("Starts").inputValue());
    await button("Apply filters").click();
    await expect(label("Ends")).toBeFocused();
    await expect(label("Ends")).toHaveAccessibleDescription(/different start/);
    await label("Starts").fill("21:00");
    await expect(p.getByRole("alert")).toHaveCount(0);
    await p.keyboard.press("Escape");
    await range.selectOption("all");
    await label("Find usage").fill("Orbit");
    await expect(p.locator(".st-ledger").first()).toContainText("Orbit");
    await label("Find usage").fill("");
    await p.setViewportSize({ width: 390, height: 844 });
    assert.deepEqual(await check(p), []);
    for (const route of ["agents", "activity", "goals"]) {
      await visit("/#" + route);
      if (route === "goals") await p.locator("button.st-goal").first().click();
      await expect(p.locator(".st-trio > .st-stat")).toHaveCount(3);
      await expect(p.locator(".st-trio")).toBeVisible();
      assert(
        await p
          .locator(".st-trio")
          .evaluate(
            (el) =>
              Math.abs(el.getBoundingClientRect().width - el.lastElementChild.getBoundingClientRect().width) <
              1,
          ),
      );
    }
    console.log(
      "Usage controls reflow and preserve dates, search and filters. Complete metric rows on phone.",
    );
  },
  { starter: "developer" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
