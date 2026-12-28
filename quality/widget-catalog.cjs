const { run, assert, expect } = require("./harness.cjs");
run(
  async ({ p, visit, button, ep, get, post, shot }) => {
    const current = await get(ep("home-layouts"));
    const { preferences, revision } = current;
    preferences.layout.hidden = [];
    await post(ep("home-layouts"), { expectedRevision: revision, preferences });
    const saved = await get(ep("home-layouts"));
    await visit("/");
    await button("Customize Home").click();
    await button("Edit on Home").click();
    const selector = ".live-canvas [data-live-id]";
    const all = await p.locator(selector).evaluateAll((els) => els.map((e) => e.dataset.liveId));
    assert.equal(all.length, 53);
    const panel = p.locator(".hw-panel");
    const iframe = panel.frameLocator("iframe");
    const preview = iframe.locator(".home-personal-cell");
    const pick = async (group, name) =>
      panel
        .getByRole("group", { name: group, exact: true })
        .getByRole("radio", { name, exact: true })
        .check();
    // Force a background check with the original starter's explicit medium sizes.
    const checked = p.waitForResponse(
      (r) => r.url().endsWith(ep("home-layouts")) && r.request().method() === "GET",
    );
    await p.evaluate(() => window.dispatchEvent(new Event("focus")));
    await checked;
    const requests = [];
    p.on("request", (r) => {
      if (r.frame().parentFrame() && ["fetch", "xhr", "media"].includes(r.resourceType()))
        requests.push(r.resourceType());
    });
    for (const id of all) {
      await p.locator(selector + '[data-live-id="' + id + '"]').click();
      await button("Widget settings").click();
      await expect(preview).toHaveAttribute("data-widget", id);
      await expect(preview.locator(".home-panel")).toBeVisible();
      await expect(panel.locator("iframe")).toBeVisible();
      await panel.locator("fieldset").first().getByRole("radio").last().check();
      await pick("Background", "Tinted");
      await panel.getByRole("radio", { name: "Iris", exact: true }).check();
      await expect(preview.locator("h2").first()).toHaveCSS("color", "rgb(196, 171, 255)");
      assert(await preview.evaluate((e) => e.offsetWidth > 50 && e.offsetHeight > 50), id);
      if (id === "clock") {
        await pick("Date", "Hidden");
        await expect(preview.locator(".wu-center span")).toHaveCount(0);
      }
      if (id === "usage") {
        await pick("Time period", "7 days");
        await expect(preview).toContainText("7 days");
      }
      if (id === "year") {
        await pick("Ring weight", "Bold");
        await expect(preview.locator(".home-gauge-dial svg")).toHaveCSS("stroke-width", "9px");
      }
      if (["year", "clock", "usage", "projects", "calendar"].includes(id)) await shot(id);
      await panel.getByRole("button", { name: "Cancel", exact: true }).click();
      console.log("Previewed", id);
    }
    assert.deepEqual(requests, []);
    await button("Cancel").click();
    assert.deepEqual(await get(ep("home-layouts")), saved);
    console.log("All 53 widgets previewed without saving a change");
  },
  { starter: "developer" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
