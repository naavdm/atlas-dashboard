const { run, assert, expect } = require("./harness.cjs");
const { populate } = require("./populated.cjs");
const { check } = require("./audit.cjs");
run(
  async (ctx) => {
    const { p, button, shot, visit } = ctx;
    const chrome = p.context().browser().browserType().name() === "chromium";
    const cdp = chrome ? await p.context().newCDPSession(p) : null;
    await p.addInitScript({ path: require.resolve("axe-core") });
    await populate(ctx);
    const frame = p.frameLocator('iframe[title="Edit Home in miniature"]');
    const tapDrag = async (locator, dx, dy) => {
      await locator.tap({ trial: true });
      const box = await locator.boundingBox();
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let i = 1; i <= 8; i++)
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: x + (dx * i) / 8, y: y + (dy * i) / 8 }],
        });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    await button("Customize Home").tap();
    await frame.locator('[data-live-id="todos"]').waitFor();
    const height = () => p.locator('[data-widget="todos"]').evaluate((e) => e.offsetHeight);
    const before = await height();
    if (chrome) {
      await tapDrag(frame.locator('[data-live-id="todos"] .live-resize'), 0, 48);
      await expect.poll(height).toBeGreaterThan(before + 35);
      await button("Undo").tap();
      await expect.poll(height).toBe(before);
    }
    for (const [width, height] of [
      [320, 640],
      [390, 844],
      [768, 1024],
      [1366, 768],
      [1850, 896],
      [2515, 1283],
    ]) {
      await p.setViewportSize({ width, height });
      await p.waitForTimeout(120);
      const fit = await p
        .locator("dialog[open] .hl-surface")
        .evaluate((el) => ({ width: el.clientWidth, scroll: el.scrollWidth }));
      console.log(width, fit);
      await shot("edit-" + width);
      assert(fit.width >= fit.scroll - 1);
    }
    await p.setViewportSize({ width: 390, height: 844 });
    await button("Edit on Home").tap();
    await expect(p.locator(".live-toolbar")).toBeVisible();
    if (chrome) {
      const t = p.locator('[data-live-id="todos"]');
      await tapDrag(t.locator(".live-resize"), 0, 40);
      await expect.poll(height).toBeGreaterThan(before + 30);
      await button("Undo change").tap();
      const second = await p.locator('[data-live-id="insight"]').boundingBox();
      const grip = t.locator(".live-grip");
      const from = await grip.boundingBox();
      await tapDrag(grip, 15, second.y + second.height * 0.8 - from.y);
      await expect
        .poll(() => p.locator("[data-column=right] [data-widget]").first().getAttribute("data-widget"))
        .toBe("insight");
    }
    await button("Cancel").tap();
    await visit("/#notes");
    await button("About Notes").tap();
    await expect(p.locator(".st-title p")).toBeVisible();
    await button("About Notes").tap();
    await expect(p.locator(".st-title p")).toBeHidden();
    assert.deepEqual(await check(p), []);
    console.log("Touch checks passed", chrome ? "including drag and resize" : "taps and viewport checks");
  },
  { starter: "developer", touch: true, viewport: { width: 390, height: 844 } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
