const { run, expect, assert } = require("./harness.cjs");
const { populate } = require("./populated.cjs");
const { check } = require("./audit.cjs");
run(
  async (ctx) => {
    const { p, b, companyId, url, visit, ready, button, shot, restart } = ctx;
    await p.addInitScript({ path: require.resolve("axe-core") });
    await populate(ctx);
    const key = "atlas.studio.v1:" + companyId;
    // Simulate a saved device profile from before themes were introduced.
    await p.evaluate((k) => localStorage.setItem(k, JSON.stringify({ clock: "24" })), key);
    await p.reload();
    await ready();
    await visit("/#settings");
    const theme = (page, name) => page.getByRole("radio", { name, exact: true });
    const checkHome = async (page, aurora) => {
      await page.mouse.move(0, 0);
      await page.locator(".ac-insight").waitFor();
      await page.locator(".home-panel.ac-status").waitFor();
      await page.evaluate(() => document.fonts.ready);
      const text = page.locator(".ac-insight .ac-fact").first();
      await expect(text).toHaveCSS("font-family", aurora ? /Atlas Inter/ : /Atlas Display/);
      await expect(page.locator(".ac-insight h2")).toHaveCSS("font-family", /Atlas Display/);
      if (aurora) {
        const loaded = await page.evaluate(async () => {
          const faces = await Promise.all(
            [400, 500, 600].map((w) => document.fonts.load(w + ' 14px "Atlas Inter"')),
          );
          return faces.every((group) => group.length > 0 && group.every((f) => f.status === "loaded"));
        });
        assert(loaded, "All three local Inter weights should load");
      }
      const surfaces = await page.evaluate(() =>
        [".ac-insight", ".home-panel.ac-status"].map((selector) => {
          const el = document.querySelector(selector);
          const css = getComputedStyle(el);
          return [
            css.background,
            css.boxShadow,
            css.borderColor,
            css.borderRadius,
            getComputedStyle(el.querySelector("h2")).color,
          ];
        }),
      );
      assert.deepEqual(surfaces[0], surfaces[1]);
    };
    await expect(theme(p, "Aurora")).toBeChecked();
    await expect(p.getByLabel("Header clock")).toHaveValue("24");
    await shot("display");
    assert.deepEqual(await check(p), []);
    const sibling = await p.context().newPage();
    await sibling.goto(url + "/#home");
    await sibling.locator("#atlas-launch").waitFor({ state: "hidden" });
    await checkHome(sibling, true);
    const mobile = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await mobile.goto(url + "/#settings");
    await mobile.locator("#atlas-launch").waitFor({ state: "hidden" });
    await expect(theme(mobile, "Aurora")).toBeChecked();
    await theme(p, "Aurora").press("ArrowRight");
    await expect(theme(p, "Ion")).toBeChecked();
    await expect(sibling.locator("html")).not.toHaveClass(/aurora/);
    await expect(theme(mobile, "Aurora")).toBeChecked();
    await checkHome(sibling, false);
    await shot("display-ion");
    assert.deepEqual(await check(p), []);
    await p.reload();
    await ready();
    await expect(theme(p, "Ion")).toBeChecked();
    await expect(p.getByLabel("Header clock")).toHaveValue("24");
    await visit("/#home");
    await shot("home-ion");
    await visit("/#routines");
    await button("Check Deep work").click();
    await expect(button("Check Deep work")).toHaveAttribute("aria-pressed", "true");
    await mobile.locator('[data-style="ion"] .st-swatch').tap();
    await expect(theme(mobile, "Ion")).toBeChecked();
    await visit("/#settings");
    await theme(p, "Aurora").check();
    await expect(sibling.locator("html")).toHaveClass(/aurora/);
    await mobile.reload();
    await expect(theme(mobile, "Ion")).toBeChecked();
    await mobile.close();
    await sibling.close();
    await restart();
    await visit("/#routines");
    await expect(button("Check Deep work")).toHaveAttribute("aria-pressed", "true");
    await button("History and notes for Deep work").click();
    await button("Edit routine").click();
    await expect(p.getByRole("dialog")).toBeVisible();
    await p.keyboard.press("Escape");
    await visit("/#home");
    await checkHome(p, true);
    await expect(p.locator("html")).toHaveClass(/aurora/);
    await shot("home");
    // An unsupported theme cannot discard other settings.
    await p.evaluate((k) => localStorage.setItem(k, JSON.stringify({ clock: "24", theme: "unknown" })), key);
    await p.reload();
    await ready();
    await visit("/#settings");
    await expect(theme(p, "Aurora")).toBeChecked();
    await expect(p.getByLabel("Header clock")).toHaveValue("24");
    console.log(
      "Both themes, device isolation, tab sync, reload, restart, migration, routines and Insight passed.",
    );
  },
  { starter: "developer" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
