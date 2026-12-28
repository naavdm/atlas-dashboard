const { run, assert, expect } = require("./harness.cjs");
const { populate } = require("./populated.cjs");
const { check } = require("./audit.cjs");
run(
  async (ctx) => {
    const { p, ep, post, get, button, ready, restart, shot } = ctx;
    const read = () => get(ep("home-layouts"));
    const { revision, preferences } = await read();
    const seed = {
      todos: ["today", "meta:off", "accent:rose", "spacing:airy"],
      projects: ["list", "sort:za", "corner:square"],
      clock: ["24", "date:short"],
      calendar: ["agenda", "agenda:3"],
      twin: ["both", "sky:orbits"],
    };
    preferences.layout.settings = structuredClone(seed);
    await post(ep("home-layouts"), { expectedRevision: revision, preferences });
    await p.addInitScript({ path: require.resolve("axe-core") });
    await populate(ctx);
    const mini = p.frameLocator('iframe[title="Edit Home in miniature"]');
    const cell = p.frameLocator('iframe[title="Live widget preview"]').locator(".home-personal-cell");
    const dialog = p.locator(".hw-panel");
    const click = (name) => button(name).click();
    const edit = async (id, live = false) => {
      await (live ? p.locator(".live-canvas") : mini).locator('[data-live-id="' + id + '"]').click();
      await click("Widget settings");
      await expect(cell).toHaveAttribute("data-widget", id);
    };
    const audit = async () =>
      assert.deepEqual(
        (await check(p)).filter((v) => ["critical", "serious"].includes(v.impact)),
        [],
      );
    const fit = async () =>
      assert.deepEqual(
        await p
          .locator(".hw-panel,.hw-content,.hw-body,.hw-panel footer,.ws-tools,.ws-count,.ws-target")
          .evaluateAll((els) =>
            els
              .filter((e) => e.scrollWidth > e.clientWidth + 1)
              .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
          ),
        [],
      );
    const state = async () => (await read()).preferences.layout.settings;
    await click("Customize Home");
    await edit("twin");
    await expect(button("Paste style")).toBeDisabled();
    const key = async (key, focus) => {
      await p.keyboard.press(key);
      await expect(focus).toBeFocused();
      if (await focus.evaluate((el) => el.tagName === "BUTTON"))
        await expect(focus).toHaveCSS("outline-style", "solid");
    };
    await key("Tab", button("Presets"));
    await key("Enter", p.locator(".ws-title"));
    await key("Escape", button("Presets"));
    await key("Enter", p.locator(".ws-title"));
    await key("Tab", button("Theme"));
    await key("Tab", button("Lagoon"));
    await p.keyboard.press("Space");
    await expect(button("Lagoon")).toHaveAttribute("aria-pressed", "true");
    await expect(cell).toHaveAttribute("data-personalize", /sky:orbits accent:mint/);
    await shot("presets");
    await audit();
    const input = p.getByRole("textbox", { name: "Preset name" });
    await input.fill("Lagoon");
    await input.press("Enter");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await input.fill("Ocean desk");
    await input.press("Enter");
    await expect(button("Ocean desk")).toBeVisible();
    await click("Copy style");
    await expect(button("Paste style")).toBeEnabled();
    await click("Cancel");
    assert.deepEqual(await state(), seed);
    await edit("todos");
    await click("Paste style");
    await expect(cell).toHaveAttribute("data-personalize", /meta:off accent:mint/);
    await click("Compare");
    await expect(cell).toHaveAttribute("data-personalize", /accent:rose/);
    await click("Compare");
    await click("Apply to widgets");
    await expect(p.locator(".ws-title")).toBeFocused();
    await click("Preview Projects");
    await expect(cell).toHaveAttribute("data-personalize", /sort:za accent:mint/);
    const target = (w) => dialog.getByRole("checkbox", { name: w });
    await button("Preview Projects").focus();
    await key("Shift+Tab", target("Projects"));
    await p.keyboard.press("Space");
    await expect(target("Projects")).toBeChecked();
    await expect(target("Projects").locator("..")).toHaveCSS("outline-style", "solid");
    await target("Calendar").check();
    await dialog.locator(".hw-content").evaluate((el) => (el.scrollTop = 0));
    await shot("targets");
    await audit();
    await p.getByRole("searchbox", { name: "Find widgets on Home" }).fill("twin");
    await expect(dialog.getByRole("checkbox")).toHaveCount(1);
    await click("Apply (3)");
    const mint = ["accent:mint", "surface:tint", "corner:soft", "title:natural"];
    const expected = {
      ...seed,
      todos: ["today", "meta:off", ...mint],
      projects: ["list", "sort:za", ...mint],
      calendar: ["agenda", "agenda:3", ...mint],
    };
    await expect.poll(state).toEqual(expected);
    await click("Undo");
    await expect.poll(state).toEqual(seed);
    await click("Redo");
    await expect.poll(state).toEqual(expected);
    await click("Done");
    await restart();
    await p.reload();
    await ready();
    await click("Customize Home");
    await click("Edit on Home");
    await edit("projects", true);
    await click("Presets");
    await expect(button("Ocean desk")).toHaveAttribute("aria-pressed", "true");
    await click("Remove Ocean desk preset");
    await click("Remove");
    await expect(button("Ocean desk")).toHaveCount(0);
    await click("Dusk");
    for (const [width, height] of [
      [2515, 1283],
      [768, 1024],
      [650, 335],
      [320, 568],
      [390, 844],
    ]) {
      await p.setViewportSize({ width, height });
      await fit();
    }
    await shot("phone");
    await audit();
    await button("Apply to widgets").tap();
    await click("Clear");
    await expect(button("Apply (0)")).toBeDisabled();
    await click("All on Home");
    await fit();
    await shot("phone-targets");
    const count = await dialog.getByRole("checkbox").count();
    assert.equal(count, 12);
    await click("Apply (" + count + ")");
    await expect(p.locator('.home-grid [data-personalize~="accent:iris"]')).toHaveCount(count);
    await click("Undo change");
    await expect(p.locator('.home-grid [data-personalize~="accent:iris"]')).toHaveCount(0);
    await click("Redo change");
    await click("Save");
    await expect
      .poll(async () => (await state()).twin)
      .toEqual(["both", "sky:orbits", "accent:iris", "surface:ink", "spacing:tight", "corner:soft"]);
    const all = await state();
    assert.deepEqual(all.clock, seed.clock);
    assert.deepEqual(all.todos.slice(0, 2), ["today", "meta:off"]);
    assert.deepEqual(all.projects.slice(0, 2), ["list", "sort:za"]);
    console.log(
      "Presets, clipboard, visual comparison, selected and whole Home, undo, redo, restart, both editors, mobile and accessibility passed",
    );
  },
  { starter: "developer", touch: true },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
