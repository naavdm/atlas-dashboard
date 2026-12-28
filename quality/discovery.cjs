const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(async ({ p, visit, button, label, shot }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const requests = [];
  p.on("request", (r) => {
    if (r.method() !== "GET") requests.push(new URL(r.url()).pathname);
  });
  await p.setViewportSize({ width: 390, height: 720 });
  await visit("/#integrations");
  const search = label("Find integration");
  const category = label("Integration category");
  await expect(search).toBeInViewport();
  await expect(category).toBeInViewport();
  await expect(button("Manage wearables")).toBeVisible();
  for (const [query, target, title] of [
    ["body battery", "Garmin Connect", "Garmin Connect"],
    ["Apple health", "Apple Watch", "Apple Health"],
    ["Samsung watch", "Galaxy Watch", "Samsung Health"],
    ["Pixel Watch", "Fitbit / Pixel Watch", "Fitbit / Pixel Watch"],
  ]) {
    await search.fill(query);
    const setup = button("Set up " + target);
    await expect(setup).toBeInViewport();
    await expect(button("Find local tools")).toHaveCount(0);
    if (query === "body battery") {
      await shot("garmin");
      assert.deepEqual(await check(p), []);
    }
    await setup.click();
    await expect(p.getByRole("dialog").locator(".ws-heading h3")).toHaveText(title);
    await button("Close settings").click();
  }
  await search.fill("Claude Code limits");
  await button("AI quota setup").click();
  await expect(button("Claude Code")).toHaveAttribute("aria-pressed", "true");
  await p.keyboard.press("Escape");
  await search.fill(".ics");
  await expect(button("Manage calendars")).toBeVisible();
  await category.selectOption("AI");
  await expect(p.getByText("No integrations match", { exact: true })).toBeVisible();
  await button("Clear filters").click();
  await expect(search).toBeFocused();
  await expect(category).toHaveValue("all");
  await search.fill("Open Claw");
  // This server has no user home, so only the read-only explanation is available.
  await expect(button("About OpenClaw")).toBeVisible();
  await expect(button("Connect OpenClaw")).toHaveCount(0);
  await search.fill("git hub");
  await expect(button("Connect GitHub")).toBeVisible();
  await search.fill("");
  await category.selectOption("Files");
  for (const [query, dialog, action] of [
    ["hours", "Import work time"],
    ["token", "Import usage"],
    ["billing", "Organization costs", "Review organization costs"],
  ]) {
    await search.fill(query);
    // Park only the initial read in this disposable browser. The close button
    // and Escape must remain available while IndexedDB is opening.
    if (query === "billing")
      await p.evaluate(() => {
        const open = indexedDB.open.bind(indexedDB);
        indexedDB.open = (name, ...args) => (name === "atlas-organization-costs" ? {} : open(name, ...args));
      });
    await button(action ?? dialog).click();
    await expect(p.getByRole("dialog", { name: dialog })).toBeVisible();
    await p.keyboard.press("Escape");
    await expect(p.getByRole("dialog")).toHaveCount(0);
  }
  await search.fill("");
  await expect(button("Connect GitHub")).toHaveCount(0);
  for (const width of [320, 360, 384, 600, 768, 900, 1080, 1440, 2560]) {
    await p.setViewportSize({ width, height: width < 600 ? 720 : 960 });
    await expect(search).toBeVisible();
    assert(
      await p.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth + 1 &&
          [...document.querySelectorAll(".st-finder")].every((e) => e.scrollWidth <= e.clientWidth + 1),
      ),
      "horizontal overflow at " + width,
    );
    if ([320, 768, 1440].includes(width)) {
      await shot("files-" + width);
      assert.deepEqual(await check(p), []);
    }
  }
  await button("Personal").click();
  await expect(button("Manage wearables")).toHaveCount(1);
  await expect(button("Manage calendars")).toHaveCount(0);
  await expect(button("Connect Codex sessions")).toHaveCount(0);
  assert.deepEqual(
    requests.filter((path) => /detect-sources|connection|oauth|tracker|quota/.test(path)),
    [],
  );
  console.log(
    "Search, mobile launcher, category intersections, device guides, limits and file routes, no account probes.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
