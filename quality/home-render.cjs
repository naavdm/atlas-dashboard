// Check render work, not a hardware-specific time threshold. A nonzero
// transition-duration on * implicitly transitions every inherited property.
const { run, assert, expect } = require("./harness.cjs");
const { populate } = require("./populated.cjs");

run(
  async (ctx) => {
    const { p, ready, companyId, visit } = ctx;
    await populate(ctx);
    await p.addInitScript(() => {
      window.homeChanges = [];
      document.addEventListener("transitionstart", (event) => {
        if (event.target.closest(".home-personal-grid")) window.homeChanges.push(event.propertyName);
      });
    });
    const stage = p.locator(".tw-stage");
    const check = async (label, still) => {
      await expect(p.locator(".home-personal-grid")).toHaveAttribute("data-home-ready", "true");
      await expect(stage).toHaveAttribute("data-motion", "false");
      await expect(p.locator(".tw")).toContainText("7h 47m");
      const result = await p.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const layers = [...document.querySelectorAll(".tw-stars i,.tw-orbits i")];
        return {
          particles: layers.length,
          paused: layers.every((layer) => getComputedStyle(layer).animationPlayState === "paused"),
          changes: [...new Set(window.homeChanges)],
          durations: [".tasks-panel", ".task-row", ".tw-top button", ".tw-status"].map(
            (selector) => getComputedStyle(document.querySelector(selector)).transitionDuration,
          ),
        };
      });
      assert.equal(result.particles, 38, label);
      assert(result.paused, label);
      if (still) {
        assert(
          result.durations.every((list) => list.split(",").every((value) => parseFloat(value) === 0)),
          label + " has no implicit transitions",
        );
        assert.deepEqual(result.changes, [], label);
      } else {
        assert(!result.changes.includes("line-height"), label);
        // A forced style read before the device theme is applied would animate
        // the entire old palette underneath the splash on initial mount.
        assert(!result.changes.includes("color"), label);
      }
    };
    for (const mode of ["reduce", "low", "still", "system"]) {
      await p.emulateMedia({ reducedMotion: mode === "reduce" ? "reduce" : "no-preference" });
      await p.evaluate(
        ({ companyId, mode }) => {
          localStorage.setItem(
            "atlas.studio.v1:" + companyId,
            JSON.stringify({ motion: mode === "reduce" ? "system" : mode }),
          );
        },
        { companyId, mode },
      );
      await p.reload();
      await ready();
      await check(mode + " launch", mode !== "system");
      await visit("/#notes");
      await expect(stage).toHaveCount(0);
      await p.evaluate(() => {
        window.homeChanges = [];
      });
      await visit("/#home");
      await check(mode + " return", mode !== "system");
    }
    await ctx.button("Add to-do").click();
    const options = p.locator(".tasks-panel datalist option");
    const names = () => options.evaluateAll((items) => items.map((item) => item.value).sort());
    const projects = await names();
    assert.deepEqual(projects, ["Northwind", "Observatory", "Open Handbook", "Orbit SDK"]);
    await p.getByPlaceholder("What needs doing?").pressSequentially("Compare mobile startup");
    assert.deepEqual(await names(), projects);
    await p.keyboard.press("Escape");
    await expect(options).toHaveCount(0);
    await stage.scrollIntoViewIfNeeded();
    await expect(stage).toHaveAttribute("data-motion", "true");
    console.log(
      "Themed phone launch, low-power and reduced-motion transitions, warm Home and Twin activation passed",
    );
  },
  { starter: "developer", viewport: { width: 390, height: 640 }, touch: true, motion: "no-preference" },
).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
