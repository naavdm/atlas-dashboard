const { run, expect, assert } = require("./harness.cjs");
const { populate } = require("./populated.cjs");
const { check } = require("./audit.cjs");
run(
  async (ctx) => {
    const { p, shot, get, ep, button, restart, ready } = ctx;
    await p.addInitScript({ path: require.resolve("axe-core") });
    await populate(ctx);
    const read = async () => (await get(ep("home-layouts"))).preferences.layout;
    const before = await read();
    const view = p.frameLocator('iframe[title="Live widget preview"]');
    const cell = view.locator(".home-personal-cell");
    const mini = p.frameLocator('iframe[title="Edit Home in miniature"]');
    const radio = (name, group) =>
      (group ? p.getByRole("group", { name: group, exact: true }) : p).getByRole("radio", {
        name,
        exact: true,
      });
    const choose = async (name, group) => radio(name, group).check();
    const edit = async (id) => {
      await mini.locator('[data-live-id="' + id + '"]').click();
      await button("Widget settings").click();
      await expect(cell).toHaveAttribute("data-widget", id);
      await expect(cell).toBeVisible();
      await expect(p.locator("#hw-heading")).toBeFocused();
    };
    const fit = async () =>
      assert.deepEqual(
        await p
          .locator(".hw-panel,.hw-content,.hw-body,.hw-panel footer,.hw-panel fieldset")
          .evaluateAll((els) =>
            els
              .filter((e) => e.scrollWidth > e.clientWidth + 1)
              .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
          ),
        [],
      );
    const audit = async () =>
      assert.deepEqual(
        (await check(p)).filter((v) => ["critical", "serious"].includes(v.impact)),
        [],
      );
    await button("Customize Home").click();
    await edit("twin");
    await expect(view.locator(".tw-stage")).toHaveAttribute("data-motion", "false");
    await expect(cell).toContainText("7h 47m");
    await expect(view.locator(".atlas-home-shell")).toHaveCSS("background-image", "none");
    await expect(view.locator(".atlas-home-shell")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await choose("Mint");
    await choose("Tinted");
    await expect(cell).toHaveAttribute("data-personalize", /accent:mint/);
    await expect(view.locator("h2")).toHaveCSS("color", "rgb(113, 235, 188)");
    await p.locator(".hw-content").evaluate((el) => (el.scrollTop = 0));
    await shot("twin");
    await fit();
    await audit();
    await choose("Plain");
    await expect(view.locator(".tw-orbits")).toBeHidden();
    await choose("Readings only");
    await expect(view.locator(".tw-stage")).toHaveCount(0);
    await button("Compare").click();
    await expect(view.locator(".tw-stage")).toHaveCount(1);
    await button("Compare").click();
    await expect(view.locator(".tw-stage")).toHaveCount(0);
    await button("Cancel").click();
    assert.deepEqual(await read(), before);
    await edit("todos");
    await choose("Iris");
    await choose("Midnight");
    await choose("Natural");
    await choose("Compact");
    await choose("Soft");
    await choose("Projects");
    await expect(view.locator(".task-project").first()).toBeVisible();
    await shot("tasks");
    await button("Apply").click();
    const saved = ["projects", "accent:iris", "surface:ink", "spacing:tight", "corner:soft", "title:natural"];
    await expect.poll(async () => (await read()).settings?.todos).toEqual(saved);
    await button("Undo").click();
    await expect.poll(async () => (await read()).settings?.todos).toEqual(before.settings?.todos);
    await button("Redo").click();
    await expect.poll(async () => (await read()).settings?.todos).toEqual(saved);
    await button("Done").click();
    await restart();
    await p.reload();
    await ready();
    const home = p.locator('.home-grid [data-widget="todos"]');
    await expect(home.locator("h2")).toHaveCSS("color", "rgb(196, 171, 255)");
    await expect(home.locator(".tasks-panel")).toHaveCSS("border-radius", "24px");
    await button("Customize Home").click();
    await edit("todos");
    await button("Defaults").click();
    await expect(cell).toHaveAttribute("data-personalize", "");
    await choose("Completed");
    for (const [width, height] of [
      [2515, 1283],
      [900, 620],
      [768, 1024],
      [650, 335],
      [320, 568],
      [390, 844],
    ]) {
      await p.setViewportSize({ width, height });
      await fit();
      if (width === 390) {
        await radio("Today").tap();
        await radio("Gold").tap();
        await expect(cell).toHaveAttribute("data-personalize", /accent:gold/);
        await shot("phone");
        await audit();
      }
    }
    await p.keyboard.press("Escape");
    await button("Done").click();
    await p.setViewportSize({ width: 1440, height: 940 });
    await button("Customize Home").click();
    await button("Edit on Home").click();
    await p.locator('.live-canvas [data-live-id="todos"]').click();
    await button("Widget settings").click();
    await expect(cell).toHaveAttribute("data-widget", "todos");
    await button("Defaults").click();
    await button("Apply").click();
    await expect(home).not.toHaveAttribute("data-personalize", /accent:iris/);
    await button("Undo change").click();
    await expect(home).toHaveAttribute("data-personalize", /accent:iris/);
    await button("Cancel").click();
    assert.deepEqual((await read()).settings.todos, saved);
    console.log(
      "Settings preview, compare, isolated apply, undo, redo, restart, touch, accessibility, mobile and live editor passed",
    );
  },
  { starter: "developer", touch: true, motion: "no-preference" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
