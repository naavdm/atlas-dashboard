const { run, preload, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(
  async ({ p, visit, button, label, ep, get, shot, restart, url }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const outside = [];
    await p.route("**/*", (req) => {
      if (new URL(req.request().url()).origin === url) return req.continue();
      outside.push("Non-local request");
      return req.abort();
    });
    const modal = p.getByRole("dialog");
    const table = p.getByRole("table", { name: "RescueTime daily activity" });
    const before = (await get(ep("planner"))).time;
    const saved = async () => (await get(ep("connections"))).sources;
    const reconnect = async (token) => {
      await label("RescueTime API key").fill(token);
      await modal.getByRole("button", { name: "Reconnect", exact: true }).click();
    };

    await visit("/#time");
    await p.getByText("Connect a time tracker", { exact: true }).click();
    await button("Connect RescueTime").click();
    await expect(modal).toContainText("Manual refresh only");
    await expect(modal).toContainText("grant write access");
    await expect(modal.getByRole("combobox")).toHaveCount(0);
    await expect(label("RescueTime API key")).toHaveAttribute("type", "password");
    await shot("rescue-setup");
    await label("RescueTime API key").fill("fixture_rejected");
    await button("Connect and check").click();
    await expect(modal).toContainText("Connection needs attention");
    assert.equal((await saved())[0].auth, "needed");
    assert(!JSON.stringify(await saved()).includes("private response"));
    await modal.getByRole("button", { name: "Reconnect", exact: true }).click();
    await reconnect("fixture_activity");
    await expect(modal).toContainText("Read verified");
    await expect(modal).toContainText("9h tracked · 4 of 14 days reported");
    await button("Done").click();
    const [source] = await saved();
    assert.equal(source.config.minutes, 0);
    assert.equal(source.auth, "session");
    assert(!JSON.stringify(source).includes("fixture_"));
    assert(!JSON.stringify(source).includes("private "));
    await button("View in Time").click();
    await p.getByText("Daily activity and Productivity Pulse", { exact: true }).click();
    await expect(table.getByRole("row")).toHaveCount(5);
    await expect(table.getByRole("row").nth(1)).toContainText("5h 15m");
    await expect(table.getByRole("cell", { name: "84", exact: true })).toBeVisible();
    await expect(table.getByRole("cell", { name: "—", exact: true })).toBeVisible();
    await expect(table.getByRole("cell", { name: "0", exact: true })).toBeVisible();
    await expect(button("Review intervals")).toHaveCount(0);
    await expect(button("Import selected time")).toHaveCount(0);
    assert.deepEqual((await get(ep("planner"))).time, before);
    assert.deepEqual(await check(p), []);
    for (const width of [1440, 768, 390, 320, 2560]) {
      await p.setViewportSize({ width, height: width < 600 ? 800 : 920 });
      await table.scrollIntoViewIfNeeded();
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "page " + width);
      assert(await table.evaluate((el) => el.scrollWidth <= el.parentElement.clientWidth + 1), "table " + width);
      if (width === 1440 || width === 390) await shot("rescue-activity-" + width);
    }
    await p.setViewportSize({ width: 1440, height: 900 });
    await button("Refresh RescueTime").click();
    await p.getByText(/^Refresh delayed/).first().waitFor();
    await expect(table).toBeVisible();
    assert.equal((await saved())[0].updated, source.updated);
    assert(!JSON.stringify(await saved()).includes("private response"));
    await button("Refresh RescueTime").click();
    await expect.poll(async () => (await saved())[0].error).toBe(null);
    await expect(p.getByText(/^Refresh delayed/)).toHaveCount(0);

    await restart();
    await visit("/#integrations");
    await label("Find integration").fill("productivity pulse");
    await expect(button("Settings RescueTime")).toBeVisible();
    assert.equal((await saved())[0].data, null);
    await button("Manage RescueTime").click();
    await reconnect("fixture_empty");
    await expect(p.getByText("No daily activity returned for the past 14 days").first()).toBeVisible();
    await button("View in Time").click();
    await expect(table).toHaveCount(0);
    await button("Manage RescueTime").click();
    await button("Disconnect").click();
    await button("Confirm disconnect").click();
    await modal.waitFor({ state: "detached" });
    assert.equal((await saved()).length, 0);
    assert.deepEqual((await get(ep("planner"))).time, before);
    assert.deepEqual(outside, []);
    console.log("RescueTime synthetic personal key, manual read, offline recovery, restart, empty state, disconnect, responsive layouts and accessibility passed.");
  },
  { env: { NODE_OPTIONS: preload("rescuetime-fixtures.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
