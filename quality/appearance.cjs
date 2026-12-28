const { run, expect, assert } = require("./harness.cjs");
const { populate } = require("./populated.cjs");
const { check } = require("./audit.cjs");
run(
  async (ctx) => {
    const { p, ep, post, get, visit, button, ready, restart, shot, companyId, url } = ctx;
    const read = () => get(ep("home-layouts"));
    const { revision, preferences } = await read();
    preferences.layout.settings = {
      todos: ["today", "meta:off", "accent:rose", "surface:ink", "corner:square"],
      calendar: ["agenda", "agenda:3"],
    };
    await post(ep("home-layouts"), { expectedRevision: revision, preferences });
    await p.addInitScript({ path: require.resolve("axe-core") });
    await populate(ctx);
    const before = await read();
    const key = "atlas.studio.v1:" + companyId;
    const prefs = () => p.evaluate((k) => localStorage.getItem(k), key);
    const stored = await prefs();
    const dialog = p.locator(".ap-editor");
    const frame = p.frameLocator('iframe[title="Dashboard appearance preview"]');
    const press = async (name) => button(name).click();
    const open = async () => {
      await press("Edit appearance");
      await expect(frame.locator("#main-content")).toBeVisible();
      await expect(dialog).toBeVisible();
    };
    const pick = (name) => dialog.getByRole("radio", { name, exact: true }).check();
    const fit = async () =>
      assert.deepEqual(
        await p
          .locator(
            ".ap-layout,.ap-controls,.ap-heading,.ap-bar,.ap-colors div,.ap-editor form,.atlas-local-header,.home-toolbar",
          )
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
    const title = dialog.getByRole("textbox", { name: "Theme name" });
    const requests = [];
    p.on("request", (r) => {
      if (r.frame().parentFrame() && ["fetch", "xhr", "media"].includes(r.resourceType()))
        requests.push(r.resourceType());
    });
    await open();
    await expect(frame.locator(".st-nav")).toBeVisible();
    await dialog.getByLabel("Custom accent").fill("#75f1c1");
    await expect(frame.locator("html")).toHaveCSS("--look-accent", "#75f1c1");
    await press("Iris");
    await press("Plum");
    await pick("Grid");
    await title.fill("After hours");
    await dialog.locator(".ap-heading h2").click();
    await shot("editor");
    await fit();
    await audit();
    await expect(frame.locator(".ac-insight h2")).toHaveCSS("color", "rgb(199, 182, 255)");
    await expect(frame.locator(".tasks-panel h2")).toHaveCSS("color", "rgb(255, 159, 188)");
    await expect(frame.locator(".atlas-local-shell")).toHaveCSS("background-image", /linear-gradient/);
    await press("Undo appearance change");
    await expect(frame.locator("html")).toHaveAttribute("data-texture", "glow");
    await press("Redo appearance change");
    await press("Compare");
    await expect(frame.locator("html")).not.toHaveAttribute("data-look");
    await press("Compare");
    await press("Expand preview");
    await shot("expanded");
    await p.keyboard.press("Escape");
    await expect(title).toBeVisible();
    await press("Cancel");
    assert.equal(await prefs(), stored);
    assert.deepEqual(await read(), before);
    await expect(button("Edit appearance")).toBeFocused();
    await open();
    await press("Mint");
    await press("Teal");
    await pick("Natural");
    await pick("Roomy");
    await pick("Midnight");
    await pick("System");
    await dialog.getByRole("slider", { name: "Corner radius" }).press("End");
    await dialog.getByRole("slider", { name: "Text scale" }).press("ArrowRight");
    await dialog.getByLabel("Show widget borders").check();
    await shot("widgets");
    await press("Save theme");
    await expect(title).toBeFocused();
    await title.fill("Canopy");
    await press("Save theme");
    await expect(dialog).toHaveCount(0);
    await expect(p.locator("html")).toHaveAttribute("data-look", "system");
    await expect(p.locator(".ac-insight")).toHaveCSS("border-radius", "24px");
    await expect(p.locator(".tasks-panel")).toHaveCSS("border-radius", "5px");
    await expect(p.locator(".ac-insight h2")).toHaveCSS("color", "rgb(115, 237, 189)");
    await shot("saved");
    await restart();
    await p.reload();
    await ready();
    await expect(p.locator("html")).toHaveAttribute("data-look", "system");
    await visit("/#routines");
    await expect(p.locator(".st-title h1")).toHaveCSS("font-family", /system-ui/);
    await open();
    await expect(frame.locator(".st-title h1")).toBeVisible();
    await press("Iris");
    await title.fill("Iris light");
    await press("Save as new");
    await visit("/#settings/display");
    await expect(p.getByRole("combobox", { name: "Custom theme", exact: true })).toHaveValue("Iris light");
    await p.getByRole("radio", { name: "Ion", exact: true }).check();
    await expect(p.locator("html")).not.toHaveAttribute("data-look");
    await p.getByRole("combobox", { name: "Custom theme", exact: true }).selectOption("Canopy");
    const size = p.getByRole("combobox", { name: "Text size", exact: true });
    await size.selectOption("large");
    await visit("/#settings");
    await button("Guided setup").click();
    await expect(p.getByRole("dialog")).toHaveCSS(
      "font-size",
      await p
        .locator(".atlas-local-shell")
        .first()
        .evaluate((element) => getComputedStyle(element).fontSize),
    );
    await p.keyboard.press("Escape");
    await size.selectOption("normal");
    await press("Appearance editor");
    await press("Sky");
    await press("Update theme");
    await expect(dialog).toHaveCount(0);
    await visit("/#home");
    await expect(p.locator(".ac-insight h2")).toHaveCSS("color", "rgb(155, 195, 255)");
    await open();
    await press("Delete saved theme");
    await press("Remove theme");
    await expect(dialog).toHaveCount(0);
    await expect(p.locator("html")).not.toHaveAttribute("data-look");
    for (const [width, height] of [
      [2515, 1283],
      [810, 910],
      [768, 1024],
      [650, 335],
      [320, 568],
      [390, 844],
    ]) {
      await p.setViewportSize({ width, height });
      await open();
      await fit();
      if (width === 390) {
        await button("Iris").tap();
        await shot("phone");
        await audit();
      }
      await press("Cancel");
    }
    assert.deepEqual(await read(), before);
    assert.deepEqual(requests, []);
    console.log(
      "Appearance preview, comparison, undo/redo, persistence, secondary pages, widget overrides, cancel, phone, accessibility passed",
    );
  },
  { starter: "developer", touch: true },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
