const { run, assert, expect, scratch } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { join } = require("node:path");
const home = join(scratch, "agents");
run(
  async ({ p, visit, button, label, get, post, ep, shot, ready, restart }) => {
    await (await import("../tests/hermes-history-fixture.mjs")).makeHermesHistory(home);
    await (await import("../tests/openclaw-fixture.mjs")).makeOpenClaw(home);
    await p.addInitScript({ path: require.resolve("axe-core") });
    for (const [source, name] of [
      ["hermes", "Gateway"],
      ["openclaw", "OpenClaw"],
    ]) {
      const reply = await post(ep("connections"), {
        action: "connect",
        config: {
          source,
          label: name,
          id: crypto.randomUUID(),
          enabled: true,
          target: "",
          minutes: 0,
          history: true,
          ...(source === "hermes" ? { executionLog: true } : {}),
        },
      });
      assert.equal(reply.sources.at(-1).error, null);
    }
    const workspace = await get(ep("home-layouts"));
    const layout = workspace.preferences.layout;
    layout.hidden = layout.hidden.filter((id) => id !== "jobs");
    layout.lanes.center = layout.lanes.center.filter((id) => id !== "jobs").concat("jobs");
    layout.settings = { ...layout.settings, jobs: ["recent"] };
    await post(ep("home-layouts"), { expectedRevision: workspace.revision, preferences: workspace.preferences });
    await visit("/");
    // "Working" started after "Before dispatch" but its previous result is
    // older. The card must use the current start when ordering recent jobs.
    const monitor = p.locator('.home-grid [data-widget="jobs"]');
    await expect(monitor).toContainText(/Working.*Before dispatch/s);
    await visit("/#agents");
    await button("With schedules").click();
    await button("View agent Scout").click();
    const dialog = p.getByRole("dialog");
    await expect(dialog).toContainText("913 tokens");
    await expect(dialog).toContainText("1 linked automation");
    assert.deepEqual(await check(p), []);
    await shot("agent-details");
    await dialog.getByRole("button", { name: /^Release checks OpenClaw/ }).click();
    await expect(dialog).toContainText("1 of 2 · 50%");
    await expect(dialog).toContainText("1m 15s");
    await expect(dialog).toContainText("Last success");
    await expect(dialog).toContainText("Last failure");
    await shot("automation-details");
    assert.deepEqual(await check(p), []);
    await button("Close dialog").click();
    await button("Needs attention").click();
    await p.getByText("Daily checks", { exact: true }).click();
    await expect(dialog).toContainText("Delivery failed after execution");
    await expect(dialog).toContainText("30s");
    await expect(dialog).toContainText("1 of 2 · 50%");
    await button("Failures only · 1").click();
    await expect(dialog.locator(".st-run-timeline")).toContainText("25s");
    await expect(dialog.locator(".st-run-timeline")).not.toContainText("35s");
    await p.setViewportSize({ width: 390, height: 850 });
    await shot("history-mobile");
    await button("Close dialog").click();
    await button("Failed").click();
    await expect(p.getByText("Dormant", { exact: true })).toHaveCount(0);
    await button("Paused").click();
    await p.getByText("Dormant", { exact: true }).waitFor();
    await button("All").click();
    await label("Sort schedules").selectOption("usage");
    await expect(p.locator(".st-job").first()).toContainText("Release checks");
    for (const width of [320, 390, 768, 1280, 1920, 2560]) {
      await p.setViewportSize({ width, height: width < 600 ? 850 : 980 });
      await p.waitForTimeout(140);
      assert(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        "horizontal overflow at " + width,
      );
      if (width === 390) await shot("automations-mobile");
    }
    await p.setViewportSize({ width: 1440, height: 940 });
    assert.deepEqual(await check(p), []);
    await shot("automation-directory");
    await button("Add tracker").click();
    await label("Automation name").fill("Export readiness");
    await label("Agent").fill("Builder");
    await button("Save tracker").click();
    await button("Log result").click();
    await label("Duration in seconds (optional)").fill("94.25");
    await button("Record result").click();
    await dialog.waitFor({ state: "detached" });
    await expect.poll(async () => (await get(ep("planner"))).jobs[0].data.history[0].durationMs).toBe(94250);
    await restart();
    await p.reload();
    await ready();
    await button("Log result").click();
    await expect(dialog).toContainText("1m 34s");
    await button("Agent · Builder").click();
    await expect(dialog).toContainText("Export readiness");
    await button("Close dialog").click();
    const planner = await get(ep("planner"));
    const history = Array.from({ length: 250 }, (_, i) => ({
      result: "success",
      at: new Date(Date.UTC(2022, 0, 1, 0, -i)).toISOString(),
      note: "",
    }));
    const filled = await post(ep("planner"), {
      expectedRevision: planner.revision,
      requestId: crypto.randomUUID(),
      change: { action: "jobs", data: { ...planner.jobs[0].data, history } },
    });
    await visit("/#automations");
    await p.reload();
    await ready();
    await button("Log result").click();
    await label("Recorded at").fill("2019-01-03T11:00");
    await label("Next expected run").fill("2020-01-03T11:00");
    await button("Record result").click();
    await expect(dialog).toContainText("after the latest recorded result");
    await label("Next expected run").fill("");
    await button("Record result").click();
    await expect(dialog).toContainText("older than the 250 saved runs");
    assert.equal((await get(ep("planner"))).revision, filled.revision);
    await label("Recorded at").fill("2022-05-01T10:00");
    await p.getByRole("combobox", { name: "Result", exact: true }).selectOption("failed");
    await button("Record result").click();
    await dialog.waitFor({ state: "detached" });
    const saved = (await get(ep("planner"))).jobs[0].data.history;
    assert.equal(saved.length,250);
    assert.equal(saved[0].result,"failed");
    await button("Log result").click();
    await dialog.getByRole("button",{name:"AI Usage",exact:true}).click();
    await button("Log usage").click();
    await expect(dialog.getByRole("combobox",{name:"Automation",exact:true})).toContainText("Export readiness");
    console.log(
      "Agent and automation drill-down, source history, failure/paused filters, partial durations, accessibility and restart passed using isolated ledger fixtures.",
    );
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
