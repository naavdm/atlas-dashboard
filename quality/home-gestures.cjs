const { run, assert, expect } = require("./harness.cjs");
const { populate } = require("./populated.cjs");

run(
  async (ctx) => {
    const { p, button, shot, get, ep } = ctx;
    await populate(ctx);
    const read = () => get(ep("home-layouts"));
    const initial = await read();
    const twinStage = p.locator(".tw-stage");
    await expect(twinStage).toHaveAttribute("data-motion", "true");
    await button("Customize Home").click();
    await expect(twinStage).toHaveAttribute("data-motion", "false");
    await button("Edit on Home").click();
    const layer = p.locator(".live-canvas");
    const card = (id) => layer.locator('[data-live-id="' + id + '"]');
    const lane = (name) =>
      p
        .locator('[data-column="' + name + '"] [data-widget]')
        .evaluateAll((els) => els.map((el) => el.dataset.widget));
    const box = (id) => card(id).boundingBox();
    const drag = async (target, dx, dy) => {
      await target.scrollIntoViewIfNeeded();
      const r = await target.boundingBox();
      const x = r.x + r.width / 2,
        y = r.y + r.height / 2;
      await p.mouse.move(x, y);
      await p.mouse.down();
      await p.mouse.move(x + dx, y + dy, { steps: 9 });
      return { x, y };
    };
    const cancel = async () => {
      await p.keyboard.press("Escape");
      await p.mouse.up();
      await expect(layer).not.toHaveAttribute("data-drag", /.+/);
      await expect(layer.locator(".live-ghost")).toBeHidden();
      await expect(layer.locator(".live-dimensions")).toBeHidden();
    };
    const status = card("status"),
      width = status.locator('[data-axis="width"]'),
      height = status.locator('[data-axis="height"]');
    await status.click();
    await expect(twinStage).toHaveAttribute("data-motion", "false");
    const old = await box("status"),
      quota = await box("quota"),
      twin = await box("twin");
    const original = await lane("left");
    const handle = await width.boundingBox();
    assert(handle.x > old.x + old.width / 2);
    const right = await box("todos");
    assert((await card("todos").locator('[data-axis="width"]').boundingBox()).x < right.x + right.width / 2);
    const delta = Math.round((twin.width - old.width) / 2);
    await drag(width, delta - 3, 24);
    await expect(layer).toHaveAttribute("data-snap-x", "true");
    await expect
      .poll(async () => Math.abs((await box("status")).width - (await box("twin")).width))
      .toBeLessThan(2);
    // A wider column can reflow its text. A width-only gesture must keep
    // automatic heights instead of silently turning them into fixed rows.
    await expect(p.locator('[data-widget="status"]')).not.toHaveAttribute("data-height", "");
    assert(Math.abs((await box("status")).height - old.height) < 6);
    const guideX = await layer.locator(".live-guide-x").boundingBox();
    const snapped = await box("status");
    assert(Math.abs(guideX.x - snapped.x - snapped.width) < 2);
    await shot("snap-width");
    await p.keyboard.down("Alt");
    await expect(layer).toHaveAttribute("data-snap-x", "false");
    await p.keyboard.up("Alt");
    await expect(layer).toHaveAttribute("data-snap-x", "true");
    await cancel();
    await expect.poll(async () => (await box("status")).width).toBe(old.width);
    await p.keyboard.down("Alt");
    await drag(width, delta - 3, 24);
    await expect(layer).toHaveAttribute("data-snap-x", "false");
    await p.mouse.up();
    await p.keyboard.up("Alt");
    await expect.poll(async () => Math.round((await box("status")).width - old.width)).toBe(delta - 3);
    await button("Undo change").click();
    const equal = Math.round((quota.height - old.height) / 2);
    await drag(height, 38, equal + 3);
    await expect(layer).toHaveAttribute("data-snap-y", "true");
    await expect
      .poll(async () => Math.abs((await box("status")).height - (await box("quota")).height))
      .toBeLessThan(2);
    assert.equal((await box("status")).width, old.width);
    const guideY = await layer.locator(".live-guide-y").boundingBox();
    const taller = await box("status");
    assert(Math.abs(guideY.y - taller.y - taller.height) < 2);
    await shot("snap-height");
    await p.mouse.up();
    await button("Undo change").click();
    await expect(button("Undo change")).toBeDisabled();
    const start = await drag(height, 0, 45);
    await p.mouse.move(start.x, start.y, { steps: 4 });
    await p.mouse.up();
    await expect(button("Undo change")).toBeDisabled();
    const target = await box("todos");
    await drag(status, target.x + target.width / 2 - old.x - old.width / 2, 12);
    await expect(layer.locator(".live-ghost small")).toHaveText("Before To-dos");
    await expect(layer.locator(".live-map [data-current]")).toHaveCount(1);
    await shot("dragging");
    await cancel();
    assert.deepEqual(await lane("left"), original);
    await status.press("ArrowDown");
    await expect.poll(async () => (await lane("left"))[1]).toBe("status");
    await expect(status).toBeFocused();
    await expect(layer.locator("[role=status]")).toContainText("position 2");
    await status.press("ArrowRight");
    await expect.poll(async () => (await lane("center"))[1]).toBe("status");
    await status.press("Control+z");
    await status.press("Control+z");
    await expect.poll(() => lane("left")).toEqual(original);
    await status.press("Shift+Alt+ArrowDown");
    await expect.poll(async () => Math.round((await box("status")).height - old.height)).toBe(1);
    // A device draft has its own document, keyboard focus and undo history.
    await button("Preview devices").click();
    await button("Edit layout").click();
    const device = p.frameLocator('iframe[title="Home draft preview"]');
    const first = device.locator("[data-live-id]").first();
    await first.waitFor();
    await first.press("Shift+ArrowDown");
    const undo = p.locator(".hp-editor").getByRole("button", { name: "Undo change" });
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(undo).toBeDisabled();
    await button("Back to editing").click();
    await expect(p.locator(".hp-preview")).toHaveCount(0);
    await button("Cancel").click();
    await expect(layer).toHaveCount(0);
    await expect(twinStage).toHaveAttribute("data-motion", "true");
    assert.deepEqual((await read()).preferences.layout, initial.preferences.layout);
    console.log(
      "Independent axes, snapping and bypass, actual drop preview, cancellation, keyboard and draft isolation passed",
    );
  },
  { starter: "developer", motion: "no-preference" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
