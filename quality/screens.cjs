const { run, save, assert, expect } = require("./harness.cjs");
const { populate } = require("./populated.cjs");
const sizes = [
  [1366, 768],
  [1440, 900],
  [1850, 896],
  [1920, 1080],
  [2515, 1283],
  [2560, 1440],
  [3440, 1440],
  [3840, 2160],
  [1024, 768],
  [768, 1024],
  [390, 844],
  [320, 640],
];
const { routes, measure } = require("./screen-tools.cjs");
const { check } = require("./audit.cjs");
run(
  async (ctx) => {
    const { p, shot } = ctx;
    const pages = process.env.ATLAS_QA_PAGES?.split(",") || routes;
    await p.addInitScript({ path: require.resolve("axe-core") });
    await populate(ctx);
    const ion = process.env.ATLAS_QA_THEME === "ion";
    if (ion) {
      await ctx.visit("/#settings/display");
      await p.getByRole("radio", { name: "Ion", exact: true }).check();
      await ctx.visit("/");
    }
    await expect(p.locator(".ac-insight .ac-fact").first()).toHaveCSS(
      "font-family",
      ion ? /Atlas Display/ : /Atlas Inter/,
    );
    const scan = {},
      layout = {};
    for (const page of pages) {
      await p.setViewportSize({ width: 1440, height: 900 });
      await p.evaluate((hash) => (location.hash = hash), page);
      await p
        .locator(page === "home" ? ".atlas-home" : "main .st-page h1")
        .first()
        .waitFor();
      await p.waitForTimeout(330);
      await p.evaluate(() => document.fonts.ready);
      await shot(page);
      scan[page] = await check(p);
      save("accessibility.json", scan);
      layout[page] = {};
      for (const [width, height] of sizes) {
        await p.setViewportSize({ width, height });
        await p.evaluate(
          () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
        );
        if (page === "home" && [1920, 2515, 2560, 3440].includes(width)) {
          const shelf = p.locator(".pr-cards");
          await expect(shelf.locator("article")).toHaveCount(4);
          const overflow = await shelf.evaluate((s) => s.scrollHeight - s.clientHeight);
          assert(overflow <= 1, "Four project covers should fit at " + width + " (extra " + overflow + "px)");
        }
        const issues = await p.evaluate(measure);
        if (issues.overflow || issues.boxes.length || issues.offscreen.length) layout[page][width] = issues;
        if (width === 390 || (page === "home" && [1366, 1850, 1920, 2515, 2560, 3440, 768].includes(width)))
          await shot(page + "-" + width);
      }
      console.log(
        page,
        "overflow",
        Object.keys(layout[page])
          .filter((k) => layout[page][k].overflow)
          .join(",") || "none",
        "axe",
        scan[page].map((v) => v.id + "(" + v.count + ")").join(",") || "clear",
      );
      save("layout.json", layout);
    }
    assert.deepEqual(
      Object.keys(layout).filter((page) => Object.values(layout[page]).some((row) => row.overflow)),
      [],
      "Page has a horizontal scrollbar",
    );
    assert.deepEqual(
      Object.keys(scan).filter((page) => scan[page].some((v) => ["serious", "critical"].includes(v.impact))),
      [],
      "Serious accessibility violations",
    );
    console.log(
      pages.length + " pages, " + sizes.length + " viewports per page, isolated populated workspace",
    );
  },
  { starter: "developer" },
).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
