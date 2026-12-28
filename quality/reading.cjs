// Layout stress with touch emulation and combinations of optional settings.
const { run, save, expect, assert } = require("./harness.cjs");
const { populate } = require("./populated.cjs");
const { routes, measure } = require("./screen-tools.cjs");
const { check } = require("./audit.cjs");
const dimensions = [
  [320, 568],
  [568, 320],
  [640, 480],
  [962, 560],
  [1366, 768],
  [1850, 896],
  [2515, 1283],
];
run(
  async (ctx) => {
    const { p, button, shot, ready } = ctx;
    const label = (name) =>
      p.getByRole(name === "Higher contrast text" ? "checkbox" : "combobox", { name, exact: true });
    await p.addInitScript({ path: require.resolve("axe-core") });
    await populate(ctx);
    await p.setViewportSize({ width: 320, height: 568 });
    const nav = async (title) => {
      await button("Open navigation").tap();
      await p.getByRole("navigation").getByRole("link", { name: title, exact: true }).tap();
      await expect(p.getByRole("dialog")).toHaveCount(0);
    };
    await nav("Settings");
    await label("Text size").selectOption("large");
    await label("Higher contrast text").tap();
    await expect(label("Higher contrast text")).toBeChecked();
    await label("Sidebar position").selectOption("right");
    await label("Sidebar").selectOption("open");
    await p.reload();
    await ready();
    await expect(label("Higher contrast text")).toBeChecked();
    await expect(label("Text size")).toHaveValue("large");
    await nav("Tasks");
    await button("New task").tap();
    await expect(p.getByRole("dialog")).toBeVisible();
    await p.keyboard.press("Escape");
    await expect(p.getByRole("dialog")).toHaveCount(0);
    await p.evaluate(() => {
      location.hash = "home";
    });
    const quota = p.locator(".aq-trend svg[role=slider]");
    const read = async (locator) => {
      await locator.scrollIntoViewIfNeeded();
      const box = await locator.boundingBox();
      assert(box?.width > 80);
      await locator.tap({ position: { x: Math.round(box.width * 0.24), y: Math.round(box.height / 2) } });
      if (locator === quota) {
        const dialog = p.getByRole("dialog", { name: "Quota activity" });
        await expect(dialog).toBeVisible();
        await dialog.getByRole("button", { name: "Close dialog" }).tap();
        await expect(locator).toBeFocused();
      }
      await p.waitForTimeout(170);
      const v = Number(await locator.getAttribute("aria-valuenow")),
        max = Number(await locator.getAttribute("aria-valuemax"));
      assert(v > 0 && v < max * 0.6, "Touch selection was not retained at " + v + " of " + max);
      await locator.focus();
      await locator.press("End");
      await expect(locator).toHaveAttribute("aria-valuenow", String(max));
    };
    await read(quota);
    await p.evaluate(() => {
      location.hash = "usage";
    });
    await read(p.locator(".st-chart-interact").first());
    await p.locator(".usage-analysis > summary").click();
    await label("Usage weekday").selectOption("3");
    await label("Usage hour").selectOption("7");
    await expect(p.getByRole("slider", { name: "Recorded weekday and hour" })).toHaveAttribute(
      "aria-valuenow",
      "80",
    );
    const findings = [],
      checks = {};
    for (const route of routes) {
      await p.setViewportSize({ width: 320, height: 568 });
      await p.evaluate((v) => {
        location.hash = v;
      }, route);
      await p.waitForTimeout(170);
      await p
        .locator(route === "home" ? ".atlas-home" : "main .st-page h1")
        .first()
        .waitFor();
      await p.evaluate(() => document.fonts.ready);
      for (const [width, height] of dimensions) {
        await p.setViewportSize({ width, height });
        await p.evaluate(
          () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
        );
        const issues = await p.evaluate(measure);
        if (route === "home") {
          const tabs = p.locator(".task-views");
          await expect(tabs.locator("button")).toHaveCount(5);
          const fits = await tabs.evaluate((group) => {
            const projects = group.querySelector('[data-view="projects"]');
            const range = document.createRange();
            range.selectNodeContents(projects);
            return (
              range.getClientRects().length === 1 &&
              group.scrollWidth <= group.clientWidth + 1 &&
              [...group.querySelectorAll("button")].every((b) => b.scrollWidth <= b.clientWidth + 1)
            );
          });
          assert(fits, "To-do view labels should fit at " + width + "px");
        }
        if (route === "calendar") {
          const weekdays = await p.locator(".st-days > small").evaluateAll((nodes) =>
            nodes.map((node) => {
              const range = document.createRange();
              range.selectNodeContents(node);
              const { left, right } = range.getBoundingClientRect();
              return { left, right, lines: range.getClientRects().length };
            }),
          );
          assert.equal(weekdays.length, 7);
          assert(
            weekdays.every((day, i) => day.lines === 1 && (!i || weekdays[i - 1].right < day.left)),
            "Weekday labels wrapped or overlapped at " + width,
          );
        }
        const extra = await p.evaluate(() => {
          const head = document.querySelector(".atlas-local-header");
          const cut = [
            ...document.querySelectorAll(
              ".st-nav[data-expanded=true] a,.st-nav[data-expanded=true] .st-collapse",
            ),
          ]
            .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 2)
            .map((e) => e.innerText);
          const tiny = [...document.querySelectorAll("button,a,summary,label:has(> input[type=checkbox])")]
            .filter((e) => {
              const r = e.getBoundingClientRect();
              return (
                r.width > 2 && r.height > 2 && (r.width < 23.99 || r.height < 23.99) && !e.closest("[inert]")
              );
            })
            .map((e) => [
              (typeof e.className === "string" && e.className) || e.tagName,
              e.getAttribute("aria-label") || e.textContent?.trim().slice(0, 20),
            ]);
          return { head: head.scrollWidth - head.clientWidth, cut, tiny: innerWidth === 320 ? tiny : [] };
        });
        if (
          issues.overflow ||
          issues.offscreen.length ||
          issues.boxes.length ||
          extra.head > 2 ||
          extra.cut.length ||
          extra.tiny.length
        ) {
          findings.push({ route, width, ...issues, ...extra });
        }
        if (width === 320 && ["home", "tasks", "calendar", "settings", "usage", "projects"].includes(route)) {
          await shot(route + "-phone");
          checks[route] = await check(p);
        }
        if (route === "home" && [1850, 1366].includes(width)) await shot(route + "-" + width);
      }
      save("findings.json", findings);
      save("checks.json", checks);
    }
    await p.setViewportSize({ width: 768, height: 520 });
    await p.emulateMedia({ forcedColors: "active" });
    const forced = await p.evaluate(() => matchMedia("(forced-colors:active)").matches);
    await shot("settings-contrast");
    await p.keyboard.press("Control+k");
    await p.getByRole("searchbox").fill("Home");
    await p.keyboard.press("Enter");
    await expect(p.locator(".atlas-home")).toBeVisible();
    await shot("home-contrast");
    if (forced) await expect(p.locator(".st-wordmark img")).toHaveCSS("background-color", "rgb(4, 19, 30)");
    await p.keyboard.press("Shift+P");
    await expect(p.locator(".atlas-home")).toBeHidden();
    await expect(p).toHaveTitle("Private · Atlas");
    await button("Reveal workspace").tap();
    await expect(p.locator(".atlas-home")).toBeVisible();
    assert.deepEqual(
      findings.filter((f) => f.overflow || f.head > 2 || f.cut.length),
      [],
      "Layout or navigation clipping",
    );
    assert.deepEqual(
      Object.keys(checks).filter((route) =>
        checks[route].some((v) => ["serious", "critical"].includes(v.impact)),
      ),
      [],
      "Serious accessibility violations",
    );
    console.log(
      "Large text, high contrast, touch and right navigation, " +
        routes.length * dimensions.length +
        " layouts. System forced colors " +
        (forced ? "active" : "unavailable in this engine"),
    );
  },
  { starter: "developer", touch: true },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
