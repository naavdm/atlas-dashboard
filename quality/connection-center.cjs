const { run, expect, assert, scratch } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { mkdtempSync, mkdirSync, writeFileSync } = require("node:fs");
const home = mkdtempSync(scratch + "/tool-hints-");
mkdirSync(home + "/.hermes/cron", { recursive: true });
mkdirSync(home + "/.local/share/chatgpt-desktop-account", { recursive: true });
run(
  async ({ p, visit, button, label, shot, get, ep, ready, restart }) => {
    const calls = [];
    p.on("request", (r) => {
      if (r.url().includes("/detect-sources/")) calls.push(r.method());
    });
    await p.addInitScript({ path: require.resolve("axe-core") });
    await visit("/#integrations");
    await button("Find local tools").waitFor();
    assert.deepEqual(calls, []);
    await shot("center");
    assert.deepEqual(await check(p), []);
    await button("Find local tools").click();
    await button("Review Codex sessions · Desktop").click();
    await expect(p.getByRole("combobox", { name: "Session location" })).toHaveValue("desktop");
    assert.deepEqual(calls, ["POST"]);
    await button("Close dialog").click();
    assert.equal((await get(ep("connections"))).sources.length, 0);
    await button("AI quota setup").click();
    await button("Claude Code").click();
    await expect(p.getByRole("dialog")).toContainText("--claude-setup");
    await expect(button("Check Claude Code limits")).toHaveCount(0);
    await button("Open quota guide").click();
    await expect(p.getByRole("dialog")).toHaveCount(2);
    await p.keyboard.press("Escape");
    await p.keyboard.press("Escape");
    await p.getByRole("dialog").waitFor({ state: "detached" });
    await visit("/#integrations/connect%3Ahermes");
    await p.getByRole("combobox", { name: "Refresh while open" }).selectOption("0");
    await button("Connect and check").click();
    await p.getByText("Connection needs attention").waitFor();
    await expect(p.getByRole("dialog")).toContainText("No readable Hermes");
    assert.deepEqual(await check(p), []);
    writeFileSync(
      home + "/.hermes/cron/jobs.json",
      JSON.stringify({ jobs: [{ id: "fixture", name: "Daily update", last_status: "ok" }] }),
    );
    await button("Check again").click();
    await p.getByText("Read verified", { exact: true }).waitFor();
    await shot("verified");
    assert.deepEqual(await check(p), []);
    await button("Done").click();
    await button("Needs attention 0").click();
    await p.getByText("No connections need attention.").waitFor();
    await button("All 1").click();
    await label("Find integration").fill("does-not-exist");
    await button("Clear filters").click();
    await button("Work").click();
    await expect(button("Connect GitHub")).toBeVisible();
    await expect(button("Connect Claude Code sessions")).toHaveCount(0);
    await restart();
    await p.reload();
    await ready();
    await button("Needs attention 1").click();
    await p.getByText("Awaiting refresh", { exact: true }).waitFor();
    await button("Refresh Hermes").click();
    await p.getByText("No connections need attention.").waitFor();
    await button("All 1").click();
    for (const width of [320, 390, 768, 1280, 1920, 2560]) {
      await p.setViewportSize({ width, height: width < 600 ? 800 : 960 });
      await p.waitForTimeout(140);
      assert(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        "horizontal overflow at " + width,
      );
      if (width === 390) await shot("center-mobile");
    }
    await p.setViewportSize({ width: 390, height: 840 });
    await button("Manage Hermes").click();
    assert.deepEqual(await check(p), []);
    await shot("source-settings");
    console.log(
      "Connection Center • opt-in detection, quota help, first-read failure/retry, filters, restart, accessibility, mobile and wide layouts passed.",
    );
  },
  { env: { ATLAS_USER_HOME: home } },
)
  .then(() =>
    run(
      async ({ visit, button, p }) => {
        await visit("/#integrations/connect%3Aclaude");
        await expect(p.getByRole("dialog")).toContainText("isolated preview");
        await expect(button("Connect and check")).toHaveCount(0);
        await expect(button("Find local tools")).toHaveCount(0);
        console.log("Preview cannot detect tool folders or initiate a local source.");
      },
      { env: { ATLAS_USER_HOME: home, ATLAS_PREVIEW: "1" } },
    ),
  )
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
