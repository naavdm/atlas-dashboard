const { run, expect, assert, scratch, live, preload } = require("./harness.cjs");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const file = join(scratch, ".atlas-metrics", "checks.json");
mkdirSync(join(scratch, ".atlas-metrics"));
const supply = (n) => writeFileSync(file, JSON.stringify({ results: [{ score: n }], notes: "not returned" }));
supply(82);
run(
  async ({ p, visit, button, label, shot, get, ep, ready, restart }) => {
    await visit("/#integrations");
    const dialog = p.getByRole("dialog");
    const select = (name, value) => dialog.getByRole("combobox", { name, exact: true }).selectOption(value);
    const test = (label) => p.getByText(label, { exact: true }).first();
    const endpoint = live
      ? "https://api.npmjs.org/downloads/point/last-week/express"
      : "https://status.example.org/downloads";
    for (const type of ["Public", "Local"]) {
      const local = type === "Local",
        name = local ? "Build score" : "Package downloads";
      await button("Connect " + type + " JSON metric").click();
      await label("Connection name").fill(name);
      if (local) await label("Metric file name").fill("checks");
      else await label("Public JSON URL").fill(endpoint);
      await label("Numeric field").fill(local ? "results.0.score" : "downloads");
      await select("Refresh while open", "0");
      if (local) await label("Keep local result history").check();
      await button("Connect and check").click();
      await button("Manage " + name).waitFor();
    }
    const state = await get(ep("connections"));
    const [remote, local] = state.sources;
    assert.deepEqual(
      state.sources.map((s) => s.error),
      [null, null],
    );
    assert(!JSON.stringify(state).includes("not returned"));
    assert(Number.isSafeInteger(remote.data.metric) && remote.data.metric > 0);
    assert.equal(remote.samples, undefined);
    assert.equal(local.data.metric, 82);
    assert.equal(local.samples.length, 1);
    if (live) console.log("Live public npm downloads response · number verified");
    await visit("/#widgets");
    await button("Create widget").click();
    await label("Widget title").fill("Build readiness");
    await select("Data source", "metric");
    await select("Metric connection", local.config.id);
    await select("Visualization", "ring");
    await label("Target").fill("100");
    await expect(dialog.locator(".st-design-ring")).toContainText("82%");
    await button("Save widget").click();
    await button("Place on Home").click();
    await button("Save").click();
    const card = p.locator(".ac-customA");
    await expect(card).toContainText("82%");
    await shot("metric");
    await restart();
    await p.reload();
    await ready();
    await expect(card).toContainText("Saved ·");
    await expect(card).toContainText("82%");
    supply(null);
    await visit("/#integrations");
    await button("Refresh Build score").click();
    await expect(p.getByText(/Check the name, numeric field/).first()).toBeVisible();
    await visit("/#home");
    await expect(card).toContainText("Refresh delayed");
    await expect(card).toContainText("82%");
    supply(97);
    await visit("/#integrations");
    await button("Refresh Build score").click();
    await test("Observed value · 97").waitFor();
    await visit("/#home");
    await expect(card).toContainText("97%");
    await expect(card).not.toContainText("Refresh delayed");
    await visit("/#integrations");
    await button("Manage Build score").click();
    await label("Enable connection").uncheck();
    await button("Save changes").click();
    await test("Paused").waitFor();
    await visit("/#home");
    await expect(card).toContainText("Metric paused");
    await visit("/#integrations");
    await button("Manage Build score").click();
    await button("Disconnect").click();
    await button("Confirm disconnect").click();
    await button("Manage Build score").waitFor({ state: "detached" });
    await visit("/#home");
    await expect(card).toContainText("Metric disconnected");
    console.log(
      "Public JSON, file metric, ring, retention, last good, recovery, pause and disconnect passed.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, ...(live ? {} : { NODE_OPTIONS: preload("status-sources.mjs") }) } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
