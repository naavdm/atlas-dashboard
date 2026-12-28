const { run, expect, assert, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const sizes = [
  [320, 568],
  [360, 640],
  [384, 718],
  [390, 844],
  [768, 1024],
  [1280, 720],
  [1920, 1080],
];
const results = {};
run(
  async ({ p, visit, button, ready, shot }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const wizard = p.locator("dialog[open]").filter({ has: p.locator(".az-wizard") });
    const aim = (name) => wizard.getByRole("button", { name });
    const measure = async (label, action) => {
      for (const [width, height] of sizes) {
        await p.setViewportSize({ width, height });
        await p.evaluate(() => document.fonts.ready);
        await expect(button(action)).toBeVisible();
        const dims = await wizard.evaluate((el) => {
          const stage = el.querySelector(".az-stage"),
            footer = el.querySelector(".az-footer");
          const box = (e) => e.getBoundingClientRect();
          const choices = [...stage.querySelectorAll(".az-option")].map(box);
          return {
            top: box(el).top,
            bottom: box(el).bottom,
            footer: box(footer).bottom,
            stage: stage.clientHeight,
            visible: choices.filter(
              (rect) => rect.top >= box(stage).top - 1 && rect.bottom <= box(stage).bottom + 1,
            ).length,
            minTarget: choices.length && Math.min(...choices.map((rect) => rect.height)),
            extra: el.scrollHeight - el.clientHeight,
            width: Math.max(stage.scrollWidth - stage.clientWidth, el.scrollWidth - el.clientWidth),
          };
        });
        results[label + " " + width] = dims;
        save("dimensions.json", results);
        assert(
          dims.width <= 1 &&
            dims.top >= 0 &&
            dims.bottom <= height + 1 &&
            dims.extra <= 1 &&
            dims.footer <= height + 1 &&
            dims.stage >= 145,
          label + " " + width + " " + JSON.stringify(dims),
        );
        if (width <= 390 && (label === "choices" || label === "where")) {
          assert(dims.minTarget >= 44, JSON.stringify(dims));
          if (width >= 360) assert.equal(dims.visible, label === "choices" ? 7 : 6, JSON.stringify(dims));
        }
        if (width === 384 || (width === 320 && label === "choices")) {
          await shot(label + "-" + width);
          assert.deepEqual(await check(p), []);
        }
      }
      await p.setViewportSize({ width: 384, height: 718 });
    };
    await p.setViewportSize({ width: 384, height: 718 });
    await visit();
    await p.getByRole("button", { name: /Guide me through setup/ }).click();
    await wizard.waitFor();
    await ready();
    await measure("choices", "Continue");
    await aim(/Plan my day Tasks/).click();
    await aim(/Build projects/).click();
    await aim(/Track AI usage/).click();
    await aim(/Follow my health/).focus();
    await p.keyboard.press("Space");
    await aim(/Watch my systems/).focus();
    await expect(aim(/Watch my systems/)).toBeInViewport();
    await expect(button("Continue")).toBeInViewport();
    await button("Continue").click();
    await expect(wizard.locator(".az-stage h3").first()).toBeFocused();
    await measure("where", "Continue");
    await button("Continue").click();
    await button("GitHub").click();
    await button("Codex").click();
    await measure("tools", "Continue");
    await button("Continue").click();
    await button("Garmin Connect").click();
    await measure("wearable", "Review Home");
    await button("Review Home").click();
    await measure("review", "Apply changes");
    await expect(aim(/Add a project and tasks/)).toBeInViewport({ ratio: 0.98 });
    // Very short screens use a single scroll surface. Both ends are still reachable.
    await p.setViewportSize({ width: 720, height: 340 });
    await button("Finish later").focus();
    await expect(button("Finish later")).toBeInViewport();
    await button("Live preview").focus();
    await expect(button("Live preview")).toBeInViewport();
    await p.setViewportSize({ width: 384, height: 718 });
    await button("Back").click();
    await expect(button("Garmin Connect")).toHaveAttribute("aria-pressed", "true");
    await button("Review Home").click();
    await button("Apply changes").click();
    await expect(button("Open Home")).toBeVisible();
    await measure("finish", "Open Home");
    await button("Open Home").click();
    await expect(wizard).toHaveCount(0);
    console.log(
      "Guided setup controls remain in view, keyboard scroll and previous choices preserved across screen rotation.",
    );
  },
  { empty: true },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
