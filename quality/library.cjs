const { run, assert, expect } = require("./harness.cjs");
const { populate } = require("./populated.cjs");
const { check } = require("./audit.cjs");

run(
  async (ctx) => {
    const { p, button, label, shot, get, ep, ready, restart } = ctx;
    await p.addInitScript({ path: require.resolve("axe-core") });
    await populate(ctx);
    const read = async () => (await get(ep("home-layouts"))).preferences.layout;
    const before = await read();
    const open = () => button("Widget library").click();
    const search = label("Search widgets");
    const tiles = p.locator(".wl-tile");
    const audit = async () =>
      assert.deepEqual(
        (await check(p)).filter((v) => ["critical", "serious"].includes(v.impact)),
        [],
      );
    const fit = async () =>
      assert.deepEqual(
        await p
          .locator(".wl-view,.wl-head,.wl-gallery,.wl-detail,.wl-info,.wl-card,.wl-tile")
          .evaluateAll((els) =>
            els
              .filter((e) => e.scrollWidth > e.clientWidth + 1)
              .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
          ),
        [],
      );
    await button("Customize Home").click();
    await open();
    await expect(tiles).toHaveCount(53);
    await expect(p.locator(".wl-gallery .wl-art")).toHaveCount(53);
    await p.evaluate(() => document.fonts.ready);
    await shot("desktop");
    const scroll = () => p.locator(".wl-gallery").evaluate((el) => el.scrollTop);
    await tiles.last().scrollIntoViewIfNeeded();
    const previous = await scroll();
    assert(previous > 0);
    await tiles.last().click();
    await button("Back to widgets").click();
    await expect(tiles.last()).toBeFocused();
    assert.equal(await scroll(), previous);
    await button("All widgets").click();
    await fit();
    await audit();
    await button("On Home").click();
    await expect(tiles).toHaveCount(53 - before.hidden.length);
    await button("Available").click();
    await expect(tiles).toHaveCount(before.hidden.length);
    await button("Focus & time").click();
    await search.fill("pomodoro");
    await expect(tiles.first()).toHaveAccessibleName("Focus timer");
    await search.fill("no-results-in-this-category");
    await button("Show all widgets").click();
    await expect(tiles).toHaveCount(53);
    await search.fill("claude quota");
    await expect(tiles.first()).toHaveAccessibleName("AI quota");
    await search.press("ArrowDown");
    await expect(tiles.first()).toBeFocused();
    await p.keyboard.press("Control+k");
    await expect(search).toBeFocused();
    await search.fill("counters");
    await search.press("Enter");
    await expect(button("Add to Home")).toBeVisible();
    await p.keyboard.press("Escape");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("counters");
    await search.press("Escape");
    await expect(search).toHaveValue("");
    await button("Counters").click();
    await p.locator(".wl-placement button").first().click();
    await p.getByRole("combobox", { name: "Position", exact: true }).selectOption("1");
    await shot("placement");
    await fit();
    await audit();
    await button("Add to Home").click();
    const lane = async () => {
      const l = await read();
      return l.lanes.left.filter((w) => !l.hidden.includes(w));
    };
    await expect.poll(async () => (await lane())[1]).toBe("counters");
    await button("Undo").click();
    await expect.poll(async () => (await read()).hidden.includes("counters")).toBe(true);
    await button("Redo").click();
    await expect.poll(async () => (await lane())[1]).toBe("counters");
    await button("Done").click();
    await restart();
    await p.reload();
    await ready();
    await expect(p.locator('[data-widget="counters"]')).toBeVisible();
    await button("Customize Home").click();
    await open();
    for (const [width, height] of [
      [2515, 1283],
      [1024, 768],
      [320, 568],
      [650, 335],
      [390, 844],
    ]) {
      await p.setViewportSize({ width, height });
      await fit();
      if (width === 390) {
        await label("Widget category").selectOption("All widgets");
        await shot("phone");
        await button("Focus timer").tap();
      } else await button("Focus timer").click();
      await fit();
      if (width === 390) await shot("phone-detail");
      await button("Back to widgets").click();
      await expect(button("Focus timer")).toBeFocused();
    }
    await label("Widget category").selectOption("AI & agents");
    await expect(button("AI quota")).toBeVisible();
    await button("Go to AI quota").tap();
    await button("Done").click();
    await p.setViewportSize({ width: 1440, height: 940 });
    const saved = await read();
    await button("Customize Home").click();
    await button("Edit on Home").click();
    await open();
    await button("Add Focus timer to Home").click();
    const added = p.locator('.live-canvas [data-live-id="focus"]');
    await expect(added).toHaveAttribute("aria-pressed", "true");
    await button("Undo change").click();
    await expect(added).toHaveCount(0);
    await button("Redo change").click();
    await expect(added).toBeVisible();
    await open();
    await button("Go to Focus timer").click();
    await expect(added).toHaveCount(1);
    await button("Cancel").click();
    assert.deepEqual(await read(), saved);
    console.log(
      "Library, keyboard, filters, previews, placement, restart, undo, draft and viewport checks passed",
    );
  },
  { starter: "developer", touch: true, motion: "no-preference" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
