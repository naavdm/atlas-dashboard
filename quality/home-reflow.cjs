const { run, assert, expect, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");

// Existing saved dimensions must survive a change of viewing device. In
// particular, four adjacent gauges occupy two visual rows on a phone.
run(
  async ({ p, visit, button, get, ep, ready, restart, post, shot }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const read = () => get(ep("home-layouts"));
    const first = await read();
    first.preferences.layout.settings = { todos: ["day"], clock: ["24"], year: ["value"] };
    await post(ep("home-layouts"), { expectedRevision: first.revision, preferences: first.preferences });
    const original = (await read()).preferences.layout;
    const frame = p.frameLocator('iframe[title="Edit Home in miniature"]');
    const card = (root, id) => root.locator('[data-live-id="' + id + '"]');
    const active = (root) => root.locator('[data-live-id][aria-pressed="true"]');
    const width = (root, id) => card(root, id).evaluate((el) => el.offsetWidth);
    const resize = async (width, height) => {
      await p.setViewportSize({ width, height });
      await p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    };
    const selected = async (root, id) => {
      await expect(active(root)).toHaveAttribute("data-live-id", id);
      await expect(active(root)).toBeInViewport();
    };
    const toolbarHeight = () => p.locator(".live-toolbar").evaluate((el) => el.offsetHeight);
    const year = card(p, "year");
    // All editing handles must continue to point to their own card, and
    // must not cover an unrelated widget when another line is added.
    const reflow = async (root) => {
      await expect(root.locator("[data-live-id]")).toHaveCount(12);
      await expect
        .poll(() =>
          root.locator("[data-live-id]").evaluateAll((els) => {
            const doc = els[0].ownerDocument;
            const issues = [];
            const rects = els.map((el) => el.getBoundingClientRect());
            for (let i = 0; i < els.length; i++) {
              const id = els[i].dataset.liveId,
                a = rects[i];
              const target = doc.querySelector('.home-personal-cell[data-widget="' + id + '"]');
              if (!target || a.width < 1 || a.height < 1) {
                issues.push(id + " missing");
                continue;
              }
              const actual = target.getBoundingClientRect();
              if (["top", "left", "width", "height"].some((key) => Math.abs(a[key] - actual[key]) > 2))
                issues.push(id + " detached");
              for (let j = i + 1; j < els.length; j++) {
                const b = rects[j];
                if (
                  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
                  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2
                )
                  issues.push(id + " covers " + els[j].dataset.liveId);
              }
            }
            for (const row of doc.querySelectorAll(".home-personal-dials"))
              if (row.scrollHeight > row.clientHeight + 1 || row.scrollWidth > row.clientWidth + 1)
                issues.push("clipped gauges");
            const main = doc.querySelector("#main-content");
            if (main.scrollWidth > main.clientWidth + 1) issues.push("horizontal overflow");
            return issues;
          }),
        )
        .toEqual([]);
    };
    const audits = {};
    const capture = async (name) => {
      await shot(name);
      audits[name] = await check(p);
      save("accessibility.json", audits);
    };
    await visit("/");
    await button("Customize Home").tap();
    // The main stylesheet can sit after the launch markup. The miniature
    // must use the exact same version, including during an upgrade.
    const hostCss = await p.locator("link#atlas-styles").getAttribute("href");
    await expect(frame.locator('head link[rel="stylesheet"]#atlas-styles')).toHaveAttribute("href", hostCss);
    await selected(frame, "todos");
    await button("Move later").tap();
    await selected(frame, "todos");
    await button("Undo").tap();
    await button("Widget library").tap();
    await button("Add Focus timer to Home").tap();
    await selected(frame, "focus");
    await button("Undo").tap();
    await selected(frame, "todos");
    await button("Redo").tap();
    await selected(frame, "focus");
    await button("Undo").tap();
    await selected(frame, "todos");
    await p.getByRole("combobox", { name: "Widget column" }).selectOption("left");
    await selected(frame, "todos");
    await expect(frame.locator('[data-column="left"] [data-widget="todos"]')).toHaveCount(1);
    await button("Undo").tap();
    await selected(frame, "todos");
    await expect.poll(async () => (await read()).preferences.layout.lanes).toEqual(original.lanes);
    await button("Edit on Home").tap();
    await selected(p, "todos");
    const toolbar = await toolbarHeight();
    await card(p, "todos").press("Shift+ArrowDown");
    await expect.poll(toolbarHeight).toBe(toolbar);
    await card(p, "todos").press("Control+z");
    await expect(button("Undo change")).toBeDisabled();
    await year.tap();
    const before = await width(p, "year");
    await year.press("Shift+ArrowRight");
    await expect.poll(async () => Math.abs((await width(p, "year")) - before - 16)).toBeLessThan(2);
    for (let i = 0; i < 5; i++) await year.press("Shift+ArrowUp");
    await reflow(p);
    await capture("phone-minimum");
    await resize(650, 335);
    await selected(p, "year");
    await button("Cancel").tap();

    // At this intermediate width, three gauges fit on the first line. A
    // request to widen one must not collapse both lines and shrink it.
    await resize(1024, 844);
    await button("Customize Home").click();
    await button("Edit on Home").click();
    const tablet = await width(p, "year");
    await year.press("Shift+ArrowRight");
    await expect.poll(async () => Math.abs((await width(p, "year")) - tablet - 16)).toBeLessThan(2);
    await reflow(p);
    await button("Cancel").click();

    await resize(1440, 940);
    await button("Customize Home").click();
    await button("Edit on Home").click();
    await year.press("Shift+ArrowRight");
    await year.press("Shift+ArrowDown");
    await year.press("Shift+ArrowDown");
    const custom = await width(p, "year");
    const presets = [];
    for (const size of ["small", "medium", "large"]) {
      await button(size + " size").click();
      await expect(button(size + " size")).toHaveAttribute("aria-pressed", "true");
      await reflow(p);
      presets.push(await width(p, "year"));
      await button("Undo change").click();
      await expect.poll(() => width(p, "year")).toBe(custom);
    }
    assert(presets[0] < presets[1] && presets[1] < presets[2], "Preset widths " + presets);
    const activity = card(p, "activity");
    await activity.press("Shift+ArrowDown");
    await activity.press("Control+z");
    await selected(p, "year");
    await expect(year).toBeFocused();
    await year.press("Control+Shift+z");
    await selected(p, "activity");
    await expect(activity).toBeFocused();
    await activity.press("Control+z");
    await expect(year).toBeFocused();
    await button("Save").click();
    await expect.poll(async () => (await read()).preferences.layout.geometry?.dials.year).toBe(custom);
    const saved = await read();
    assert.deepEqual(saved.preferences.layout.settings, original.settings);
    assert.deepEqual(saved.preferences.layout.lanes, original.lanes);
    assert.deepEqual(saved.preferences.layout.hidden, original.hidden);
    await restart();
    await resize(390, 844);
    await p.reload();
    await ready();
    await button("Customize Home").tap();
    await selected(frame, "todos");
    await reflow(frame);
    await card(frame, "year").tap();
    await capture("miniature");
    await button("Edit on Home").tap();
    await selected(p, "year");
    await reflow(p);
    await expect
      .poll(async () => {
        const box = await year.boundingBox();
        return p.viewportSize().height - box.y - box.height;
      })
      .toBeGreaterThan(64);
    await capture("phone-after-desktop");
    for (const [w, h] of [
      [320, 568],
      [360, 740],
      [390, 844],
      [412, 915],
      [768, 1024],
      [1024, 768],
      [1366, 768],
      [1850, 896],
      [2515, 1283],
      [3440, 1440],
      [3840, 2160],
    ]) {
      await resize(w, h);
      await reflow(p);
      await selected(p, "year");
      if (w === 320 || w === 390) assert((await toolbarHeight()) <= toolbar + 4, "toolbar jumped at " + w);
      if (w === 320 || w === 768 || w === 1850) await shot("editor-" + w);
    }
    await button("Cancel").click();
    assert.deepEqual(await read(), saved);
    assert.deepEqual(
      Object.values(audits)
        .flat()
        .filter((v) => ["critical", "serious"].includes(v.impact)),
      [],
    );
    console.log(
      "Mini and full editors, keyboard undo focus, presets, saved settings and wrapped gauges passed",
      presets,
    );
  },
  { starter: "developer", touch: true, viewport: { width: 390, height: 844 } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
