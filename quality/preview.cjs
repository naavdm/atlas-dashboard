const { run, assert, expect } = require("./harness.cjs");
run(
  async ({ p, visit, button, shot, ep, get, post, restart }) => {
    await visit();
    for (const helper of ["atlas-mcp.mjs", "atlas-usage.mjs"])
      assert.equal((await p.request.get(new URL("/" + helper, p.url()).href)).status(), 404, helper);
    await expect(p.locator(".atlas-local-brand span")).toContainText("Preview");
    await expect(p.getByText("Host metrics", { exact: true })).toBeVisible();
    await expect(p.getByText("Automatic quota stays on your device")).toBeVisible();
    assert(!(await p.getByText("./atlas", { exact: false }).count()));
    await expect(p.getByText("Test iCalendar files only")).toBeVisible();
    await button("Add calendar").click();
    await expect(p.getByText(/Import a test file only/)).toBeVisible();
    await expect(p.getByText("Connect or manage a calendar account")).toHaveCount(0);
    await p.keyboard.press("Escape");
    const sources = await get(ep("connections"));
    assert(sources.preview && !sources.secureStorage && !sources.homeAvailable);
    await post(ep("claude-setup"), { action: "prepare" }, 403);
    await button("Open AI Usage").click();
    await expect(button("Log usage")).toBeEnabled();
    await restart();
    await p.setViewportSize({ width: 320, height: 680 });
    await visit();
    await expect(p.getByText("Preview", { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await expect(p.locator(".st-wordmark small")).toBeVisible();
    assert(await p.locator(".atlas-local-header").evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot("preview-small");
    await post(ep("calendar-choices"), {
      connection: require("node:crypto").randomUUID(),
      source: "googleCalendar",
      token: "fixture-no-permission",
    }, 403);
    await visit("/#integrations/add-calendar%3AgoogleCalendar");
    await expect(p.getByText(/Isolated preview · Private accounts/)).toBeVisible();
    await expect(p.getByRole("dialog")).toHaveCount(0);
    await expect(button("Load calendars")).toHaveCount(0);
    console.log("Preview guard, local-only notices, manual usage, calendar and 320 px privacy label passed.");
  },
  { env: { ATLAS_PREVIEW: "1" }, starter: "developer" },
).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
