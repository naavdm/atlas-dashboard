// No user work, tokens or integrations. Exercise every route with outbound public network disabled.
const { run, save, assert, expect } = require("./harness.cjs");
const { routes, measure } = require("./screen-tools.cjs");
const { check } = require("./audit.cjs");
const panels = {
  activity: [["Recent host readings", "select"]],
  settings: [
    ["Show and reorder pages", 'button[aria-label="Move Tasks down"]'],
    ["Data on this device", "button.st-link"],
    ["Device diagnostics", "button.st-btn"],
  ],
  time: [["Connect a time tracker", "button"]],
  widgets: [["Share a design", 'input[type="file"]']],
};
run(
  async ({ p, visit, url, shot, get, ep }) => {
    const external = [],
      requests = [];
    await p.context().route("**/*", (route) => {
      const address = new URL(route.request().url());
      if (address.origin === url || ["data:", "blob:"].includes(address.protocol)) return route.continue();
      external.push(address.origin);
      return route.abort();
    });
    p.on("response", (response) => {
      if (response.status() >= 400) requests.push([response.status(), new URL(response.url()).pathname]);
    });
    await p.addInitScript({ path: require.resolve("axe-core") });
    const findings = {},
      scan = {};
    for (const name of routes) {
      await p.setViewportSize({ width: 390, height: 844 });
      await visit("/#" + name);
      await p
        .locator(name === "home" ? ".atlas-home" : "main .st-page h1")
        .first()
        .waitFor();
      await p.evaluate(() => document.fonts.ready);
      await p.waitForTimeout(170);
      const copy = await p.locator("main").innerText();
      assert(copy.trim().length > 12, "Unrendered empty view " + name);
      assert(
        !/\b(NaN|Infinity|undefined|Invalid Date)\b|\[object Object\]/.test(copy),
        name + " contains an invalid value",
      );
      if (["home", "projects", "usage", "integrations"].includes(name)) await shot(name + "-390");
      scan[name] = await check(p);
      for (const [width, height] of [
        [320, 568],
        [768, 1024],
        [1366, 768],
        [1850, 896],
      ]) {
        await p.setViewportSize({ width, height });
        await p.evaluate(
          () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        const issues = await p.evaluate(measure);
        if (issues.overflow || issues.offscreen.length || issues.boxes.length)
          findings[name + "-" + width] = issues;
        if (width === 1850) {
          scan[name + "-desktop"] = await check(p);
          if (["home", "projects", "usage", "integrations"].includes(name)) await shot(name + "-desktop");
        }
        if (width === 320) {
          for (const [title, selector] of panels[name] ?? []) {
            const summary = p.locator("main details > summary", { hasText: title });
            const control = summary.locator("..").locator(selector).first();
            await summary.press("Enter");
            await expect(control).toBeVisible();
            const expanded = await p.evaluate(measure);
            if (expanded.overflow || expanded.offscreen.length || expanded.boxes.length)
              findings[name + "-" + width + "-" + title] = expanded;
            await control.focus();
            await expect(control).toBeFocused();
            await summary.press("Space");
            await expect(control).toBeHidden();
          }
        }
      }
      save("layout.json", findings);
      save("accessibility.json", scan);
    }
    assert.deepEqual(external, []);
    assert.deepEqual(requests, []);
    assert.deepEqual((await get(ep("connections"))).sources, []);
    assert.equal((await get(ep("todos"))).items.length, 0);
    assert.deepEqual(
      Object.keys(scan).filter((page) => scan[page].some((v) => ["serious", "critical"].includes(v.impact))),
      [],
    );
    assert.deepEqual(findings, {});
    console.log(
      routes.length + " empty pages, four sizes, accessibility, zero external requests or preset activity",
    );
  },
  { starter: "developer" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
