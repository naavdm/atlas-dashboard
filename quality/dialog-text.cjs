// The modal portal is outside the shell. Size preferences must reach both.
const { run, assert, expect, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { populate } = require("./populated.cjs");
const densities = ["normal", "compact", "large"];
run(
  async (ctx) => {
    const { p, button, visit, shot } = ctx;
    await p.addInitScript({ path: require.resolve("axe-core") });
    await populate(ctx);
    const sizes = {};
    const measured = async (label) => {
      const metrics = await p.evaluate(async () => {
        await document.fonts.ready;
        const shell = document.querySelector(".atlas-local-shell");
        const modal = document.querySelector("dialog[open]");
        const style = (el) => Number.parseFloat(getComputedStyle(el).fontSize);
        return {
          outside: style(shell),
          inside: style(modal),
          fits: [modal, ...modal.querySelectorAll(".az-stage,.usage-filter-fields")].every(
            (e) => e.scrollWidth <= e.clientWidth + 1,
          ),
          extra: modal.scrollHeight - modal.clientHeight,
        };
      });
      sizes[label] = metrics;
      save("dialog-sizes.json", sizes);
      assert.equal(metrics.outside, metrics.inside, JSON.stringify(metrics));
      assert(metrics.fits, label + " " + JSON.stringify(metrics));
      return metrics.inside;
    };
    for (const theme of ["Aurora", "Ion"]) {
      for (const density of densities) {
        await p.setViewportSize({ width: 384, height: 718 });
        await visit("/#settings/display");
        await p.getByRole("radio", { name: theme, exact: true }).check();
        await p.getByRole("combobox", { name: "Text size", exact: true }).selectOption(density);
        await visit("/#settings");
        await p.getByRole("button", { name: /^(Guided|Resume) setup$/ }).click();
        const last = p.getByRole("button", { name: /Watch my systems/ });
        await expect(last).toBeVisible();
        const size = await measured(theme + density);
        if (density === "large") {
          assert(size >= 18);
          for (const [w, h] of [
            [320, 568],
            [684, 320],
            [1440, 900],
            [384, 718],
          ]) {
            await p.setViewportSize({ width: w, height: h });
            await measured(theme + "-large-" + w);
            if (h >= 530) await expect(button("Continue")).toBeInViewport({ ratio: 0.99 });
            await button("Use AI").focus();
            await p.keyboard.press("Shift+Tab");
            await expect(last).toBeFocused();
            await expect(last).toBeInViewport({ ratio: 0.95 });
            if (w === 384) {
              await shot(theme + "-guided");
              assert.deepEqual(await check(p), []);
            }
          }
        }
        await p.keyboard.press("Escape");
        await expect(p.getByRole("dialog")).toHaveCount(0);
      }
      assert(sizes[theme + "compact"].inside < sizes[theme + "normal"].inside);
      await visit("/#usage");
      await button("Filters").click();
      const modal = p.getByRole("dialog");
      const quiet = modal.getByRole("checkbox", { name: "Only activity in quiet hours" });
      await quiet.check();
      const end = modal.getByLabel("Ends", { exact: true });
      for (const [w, h] of [
        [320, 568],
        [680, 320],
        [890, 690],
        [384, 718],
      ]) {
        await p.setViewportSize({ width: w, height: h });
        await measured(theme + "-filters-" + w);
        await button("Close dialog").focus();
        await end.focus();
        await expect(end).toBeInViewport({ ratio: 0.95 });
        if (h >= 530) await expect(button("Apply filters")).toBeInViewport({ ratio: 0.99 });
        if (w === 384) {
          await shot(theme + "-filters");
          assert.deepEqual(await check(p), []);
        }
      }
      await button("Reset").click();
      await expect(end).toHaveCount(0);
      await button("Apply filters").click();
      await expect(modal).toHaveCount(0);
    }
    console.log("Both themes retain the selected text size and reachable controls in modal dialogs.");
  },
  { starter: "developer", touch: true },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
