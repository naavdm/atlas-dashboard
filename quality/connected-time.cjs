const { run, preload, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(
  async ({ p, visit, button, label, ep, get, shot, restart }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    for (const source of ["toggl", "wakatime"]) {
      await visit("/#integrations/connect%3A" + source);
      await expect(p.getByRole("combobox", { name: "Refresh while open" })).toHaveValue("0");
      await label("API token").fill("fixture_token");
      await button("Connect and check").click();
      await p.getByText("Read verified", { exact: true }).waitFor();
      await button("Done").click();
    }
    const sources = await get(ep("connections"));
    assert.equal(sources.sources.length, 2);
    assert(!JSON.stringify(sources).includes("private title"));
    assert(!JSON.stringify(sources).includes("fixture_token"));
    const before = await get(ep("planner"));
    await button("View in Time").first().click();
    await button("Review intervals").waitFor();
    await p.getByText("Estimated coding by day and project").click();
    await p.getByText("2h 30m estimated coding · 2 days").waitFor();
    assert.deepEqual((await get(ep("planner"))).time, before.time);
    assert.deepEqual(await check(p), []);
    await button("Review intervals").scrollIntoViewIfNeeded();
    await shot("connected-time");
    await button("Review intervals").click();
    await expect(button("Import selected time")).toBeDisabled();
    await p.getByRole("combobox", { name: "Toggl project" }).selectOption("1");
    await button("Select all 1").click();
    await expect(p.getByRole("dialog")).toContainText("60 min added after overlap checks");
    await p.getByRole("combobox", { name: "Toggl project" }).selectOption("");
    await expect(button("Import selected time")).toBeDisabled();
    await button("Select all 2").click();
    await expect(p.getByRole("dialog")).toContainText("90 min added after overlap checks");
    await shot("review-intervals");
    assert.deepEqual(await check(p), []);
    for (const width of [320, 390, 768, 1280, 1920, 2560]) {
      await p.setViewportSize({ width, height: width < 600 ? 800 : 960 });
      await p.waitForTimeout(140);
      assert(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        "page overflow at " + width,
      );
      assert(
        await p.getByRole("dialog").evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
        "dialog overflow at " + width,
      );
      if (width === 390) await shot("review-mobile");
    }
    await button("Import selected time").click();
    await p.getByText("2 intervals imported into Time.").waitFor();
    const after = await get(ep("planner"));
    assert.equal(after.time.length, before.time.length + 2);
    assert.equal(after.time.filter((r) => r.data.imported === "toggl").length, 2);
    assert.equal(
      after.time.filter((r) => r.data.imported === "toggl" && r.data.blocks.length === 1).length,
      2,
    );
    assert(!JSON.stringify(after.time).includes("private title"));
    await expect(button("Review intervals")).toHaveCount(0);
    await p.getByText("No new intervals to import.").waitFor();
    await restart();
    await visit("/#integrations");
    await expect(button("Reconnect")).toHaveCount(2);
    assert.deepEqual((await get(ep("planner"))).time, after.time);
    await button("Manage Toggl Track").click();
    await label("API token").fill("fixture_token");
    await p.getByRole("dialog").getByRole("button", { name: "Reconnect", exact: true }).click();
    await button("View in Time").click();
    await p.getByText("No new intervals to import.").waitFor();
    await visit("/#integrations/connect%3Aclockify");
    await label("Clockify workspace ID").fill(
      "https://app.clockify.me/workspaces/aabbccddeeff123456789012/settings",
    );
    await p.getByRole("combobox", { name: "Clockify data region" }).selectOption("euc1");
    await label("API token").fill("fixture_token");
    await button("Connect and check").click();
    await p.getByText("Read verified", { exact: true }).waitFor();
    await button("Done").click();
    await button("View in Time").last().click();
    await button("Review intervals").click();
    await p.getByRole("dialog", { name: "Review Clockify time" }).waitFor();
    await button("Select all 1").click();
    await expect(p.getByRole("dialog")).toContainText("30 min added after overlap checks");
    await button("Import selected time").click();
    await p.getByText("1 interval imported into Time.").waitFor();
    const clock = (await get(ep("planner"))).time.filter((r) => r.data.imported === "clockify");
    assert.equal(clock.length, 1);
    assert.equal(clock[0].data.minutes, 30);
    assert.equal(clock[0].data.title, "Clockify");
    assert(!JSON.stringify(clock).includes("private title"));
    console.log(
      "Connected time • synthetic Toggl/Clockify/WakaTime reads, no automatic import, overlap, deduplication, desktop and mobile, token loss and restart verified.",
    );
  },
  { env: { NODE_OPTIONS: preload("connected-time-fixtures.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
