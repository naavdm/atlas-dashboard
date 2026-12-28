const { run, save, assert, expect } = require("./harness.cjs");
const { populate } = require("./populated.cjs");
const { check } = require("./audit.cjs");
run(
  async (ctx) => {
    const { p, button, label, shot } = ctx;
    await p.addInitScript({ path: require.resolve("axe-core") });
    await populate(ctx);
    const scan = {},
      layout = {};
    const narrow = { width: 320, height: 640 };
    const goto = async (page) => {
      await p.evaluate((hash) => (location.hash = hash), page);
      await p.locator("main .st-page h1").first().waitFor();
    };
    await p.setViewportSize(narrow);
    await goto("tasks");
    const one = button("Edit Review the caching changes");
    await expect(one).toBeInViewport();
    await shot("tasks-320");
    await label("Task view").selectOption("today");
    await expect(p.locator(".st-task")).toHaveCount(4);
    await button("Filters").click();
    await label("Filter project").selectOption({ label: "Orbit SDK" });
    await button("Filters · 1").click();
    await expect(p.locator(".st-task")).toHaveCount(1);
    await button("Clear filters").click();
    await expect(p.locator(".st-task")).toHaveCount(4);
    await p.setViewportSize({ width: 1366, height: 768 });
    await expect(button("Today")).toHaveAttribute("aria-pressed", "true");
    await button("Filters").click();
    await label("Filter project").selectOption({ label: "Northwind" });
    await p.setViewportSize(narrow);
    await expect(button("Filters · 1")).toBeVisible();
    await button("Clear filters").click();
    for (const [page, command] of Object.entries({
      tasks: "New task",
      projects: "New project",
      calendar: "New event",
      goals: "New goal",
      routines: "New routine",
      notes: "New note",
      time: "Log time",
      personal: "Log reading",
      usage: "Log usage",
      agents: "Track agent",
      automations: "Add tracker",
    })) {
      await goto(page);
      await button(command).click();
      const modal = p.getByRole("dialog");
      await modal.waitFor();
      await shot(page);
      scan[page] = await check(p);
      for (const [width, height] of [
        [320, 568],
        [768, 460],
        [390, 844],
      ]) {
        await p.setViewportSize({ width, height });
        await p.evaluate(
          () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
        );
        const issues = await modal.evaluate((e) => {
          const rect = e.getBoundingClientRect();
          const result = [];
          if (
            rect.top < -1 ||
            rect.left < -1 ||
            rect.right > innerWidth + 1 ||
            rect.bottom > innerHeight + 1 ||
            e.scrollWidth > e.clientWidth + 2
          )
            result.push("modal");
          for (const child of e.querySelectorAll("button,input,textarea,select")) {
            const r = child.getBoundingClientRect();
            if (r.width > 3 && (r.left < rect.left - 2 || r.right > rect.right + 2))
              result.push(child.getAttribute("aria-label") || child.placeholder || child.tagName);
          }
          return result;
        });
        if (issues.length) layout[page + "-" + width] = issues;
      }
      save("accessibility.json", scan);
      save("layout.json", layout);
      console.log(page, "axe", scan[page].map((v) => v.id + "(" + v.count + ")").join(",") || "clear");
      await p.keyboard.press("Escape");
      await modal.waitFor({ state: "hidden" });
      await expect(button(command)).toBeFocused();
      await p.setViewportSize(narrow);
    }
    assert.deepEqual(layout, {});
    assert.deepEqual(
      Object.keys(scan).filter((page) => scan[page].some((v) => ["serious", "critical"].includes(v.impact))),
      [],
    );
    console.log("Compact task navigation, responsive filters, dialogs and keyboard checks passed");
  },
  { starter: "developer" },
).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
