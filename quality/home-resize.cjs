const { run, assert, expect } = require("./harness.cjs");
const { populate } = require("./populated.cjs");
const { check } = require("./audit.cjs");
run(
  async (ctx) => {
    const { p, button, visit, shot, get, ep, ready, restart, post } = ctx;
    await p.addInitScript({ path: require.resolve("axe-core") });
    await populate(ctx);
    const read = async () => await get(ep("home-layouts"));
    const widget = (id) => p.locator('.home-personal-cell[data-widget="' + id + '"]');
    const measure = async (id) => widget(id).evaluate((el) => [el.offsetWidth, el.offsetHeight]);
    // Chromium's HTML drag interceptor injects scripts into the sandboxed preview.
    // Dispatch real Chromium input directly there so the frame stays script-free.
    const cdp =
      p.context().browser().browserType().name() === "chromium" ? await p.context().newCDPSession(p) : null;
    const slide = async (root, id, dx, dy, abort = false) => {
      const handle = root.locator('[data-live-id="' + id + '"] .live-resize');
      await handle.click({ trial: true });
      const pos = await handle.boundingBox();
      const x = pos.x + pos.width / 2,
        y = pos.y + pos.height / 2;
      await p.mouse.move(x, y);
      const direct = cdp && root !== p;
      if (direct) {
        // Use the same input source for press, motion and release. Playwright's
        // cached pointer remains at the origin during raw Chromium movement.
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mousePressed",
          x,
          y,
          button: "left",
          buttons: 1,
          clickCount: 1,
        });
        for (let step = 1; step <= 8; step++)
          await cdp.send("Input.dispatchMouseEvent", {
            type: "mouseMoved",
            buttons: 1,
            button: "left",
            x: x + (step * dx) / 8,
            y: y + (step * dy) / 8,
          });
      } else {
        await p.mouse.down();
        await p.mouse.move(x + dx, y + dy, { steps: 10 });
      }
      await expect(root.locator(".live-dimensions")).toBeVisible();
      if (abort) await p.keyboard.press("Escape");
      if (direct)
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          x: x + dx,
          y: y + dy,
          button: "left",
          buttons: 0,
          clickCount: 1,
        });
      else await p.mouse.up();
    };
    const preview = p.frameLocator('iframe[title="Edit Home in miniature"]');
    const initial = await measure("status");
    const neighbor = await measure("quota");
    await button("Customize Home").click();
    await preview.locator('[data-live-id="status"]').waitFor();
    await shot("mini");
    await slide(preview, "status", 35, 24, true);
    await expect(preview.locator('[data-live-id="status"]')).toBeVisible();
    assert.deepEqual(await measure("status"), initial);
    await slide(preview, "status", 50, 31);
    const mirrored = () =>
      preview.locator('[data-widget="status"]').evaluate((el) => [el.offsetWidth, el.offsetHeight]);
    await expect.poll(async () => (await measure("status"))[0]).toBeGreaterThan(initial[0] + 35);
    const after = await measure("status");
    await expect.poll(async () => (await mirrored()).every((n, i) => Math.abs(n - after[i]) <= 2)).toBe(true);
    console.log("Initial", initial, "resized", after, "next", neighbor, await measure("quota"));
    assert(after[0] > initial[0] + 35 && after[1] > initial[1] + 24);
    assert((await measure("quota"))[1] < neighbor[1] - 20);
    await button("Undo").click();
    await expect.poll(() => measure("status")).toEqual(initial);
    await button("Redo").click();
    await expect.poll(() => measure("status")).toEqual(after);
    await expect.poll(async () => (await mirrored()).every((n, i) => Math.abs(n - after[i]) <= 2)).toBe(true);
    await button("Done").click();
    await expect
      .poll(async () => (await read()).preferences.layout.geometry?.heights.status)
      .toEqual(after[1]);
    const state = await read();
    const sample = structuredClone(state.preferences);
    sample.layout.geometry.heights.status = -1;
    await post(ep("home-layouts"), { preferences: sample, expectedRevision: state.revision }, 400);
    await restart();
    await p.reload();
    await ready();
    await expect.poll(() => measure("status")).toEqual(after);
    await button("Customize Home").click();
    await button("Edit on Home").click();
    const wide = await measure("status");
    await slide(p, "status", 35, -28, true);
    await expect.poll(() => measure("status")).toEqual(wide);
    await slide(p, "status", 30, -29);
    await expect.poll(async () => (await measure("status"))[1]).toBe(wide[1] - 29);
    const resized = await measure("status");
    assert(Math.abs(resized[0] - wide[0] - 30) < 3 && Math.abs(resized[1] - wide[1] + 29) < 3);
    await button("Undo change").click();
    await expect.poll(() => measure("status")).toEqual(wide);
    await button("Redo change").click();
    const card = p.locator('[data-live-id="status"]');
    await card.press("Shift+ArrowDown");
    await expect.poll(async () => (await measure("status"))[1]).toEqual(resized[1] + 16);
    await button("Cancel").click();
    await expect.poll(() => measure("status")).toEqual(after);
    await button("Customize Home").click();
    await button("Edit on Home").click();
    await card.click({ trial: true });
    const origin = await card.boundingBox(),
      target = await p.locator('[data-live-id="todos"]').boundingBox();
    await p.mouse.move(origin.x + 60, origin.y + 40);
    await p.mouse.down();
    await p.mouse.move(target.x + 70, target.y + 75, { steps: 10 });
    await expect(p.locator('[data-live-id="todos"]')).toHaveAttribute("data-drop", "top");
    await p.mouse.up();
    await expect(p.locator('[data-column="right"] [data-widget="status"]')).toHaveCount(1);
    await slide(p, "status", -36, 22);
    await shot("full");
    await button("Save").click();
    await expect.poll(async () => (await read()).preferences.layout.lanes.right[0]).toBe("status");
    await p.reload();
    await ready();
    await expect(p.locator('[data-column="right"] [data-widget="status"]')).toHaveCount(1);
    await p.setViewportSize({ width: 390, height: 844 });
    await button("Customize Home").click();
    await preview.locator('[data-live-id="status"]').waitFor();
    await shot("phone");
    const h = await measure("status");
    await slide(preview, "status", 0, 34);
    await expect.poll(async () => (await measure("status"))[1]).toBeGreaterThan(h[1] + 30);
    await button("Reset custom sizes").click();
    await expect(button("Reset custom sizes")).toHaveCount(0);
    await button("Done").click();
    for (const k of ["tasks", "routines"]) {
      await p.setViewportSize({ width: 1440, height: 940 });
      await visit("/#" + k);
      if (k === "routines") {
        await button("History and notes for Deep work").click();
        await expect(p.locator(".st-heat button")).toHaveCount(28);
        await p.locator(".st-heat button:enabled").first().click();
        await button("Skip").and(p.locator("dialog button")).click();
        await expect(p.locator(".st-heat [data-state=skip]").first()).toBeVisible();
        await button("History and notes for Deep work").click();
      }
      await shot(k);
      const audit = await check(p);
      assert.deepEqual(audit, []);
      for (const width of [320, 390, 768, 1024, 1366, 1850, 2515]) {
        await p.setViewportSize({ width, height: width === 320 ? 640 : 844 });
        assert(
          await p.locator("#main-content").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
          k + " " + width,
        );
        if (width === 390) await shot(k + "-phone");
      }
    }
    console.log(
      "Both editors, keyboard, bounds, undo, redo, move, resize, cancel, restart, routine history and responsive checks passed",
    );
  },
  { starter: "developer" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
