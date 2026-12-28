const { run, expect, assert, scratch, preload } = require("./harness.cjs");
run(
  async ({ p, visit, button, label, shot, get, post, ep }) => {
    const layout = await get(ep("home-layouts"));
    const names = ["serverMonitor", "clock", "todos"];
    const prefs = layout.preferences;
    prefs.layout.hidden = Object.values(prefs.layout.lanes)
      .flat()
      .filter((k) => !names.includes(k));
    prefs.layout.lanes = {
      left: ["serverMonitor", ...prefs.layout.hidden],
      center: ["clock"],
      right: ["todos"],
    };
    const change = async (mode, revision) => {
      prefs.layout.settings = { serverMonitor: [mode] };
      return post(ep("home-layouts"), { expectedRevision: revision, preferences: prefs });
    };
    const next = await change("all", layout.revision);
    await visit("/#integrations");
    for (const name of ["Prometheus", "Uptime Kuma"]) {
      await button("Connect " + name).click();
      if (name === "Uptime Kuma")
        await label("Public status page URL").fill("https://status.example.org/status/test");
      await button("Connect and check").click();
      await button("Manage " + name)
        .first()
        .waitFor();
    }
    const state = await get(ep("connections"));
    assert.deepEqual(
      state.sources.map((s) => s.error),
      [null, null],
    );
    const id = state.sources.find((s) => s.config.source === "prometheus").config.id;
    await visit("/#home");
    const card = p.locator(".ac-serverMonitor");
    await expect(card).toContainText("57 ms");
    await expect(card).toContainText("1 / 2 up");
    const wait = 1100 - (Date.now() - state.sources.find((s) => s.config.id === id).checked);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    await button("Server monitor").click();
    await button("Refresh Prometheus").click();
    await p.getByText("Service returned HTTP 503. Try refreshing later.").waitFor();
    await visit("/#home");
    await expect(card).toContainText("Last known");
    await expect(card).toContainText("Refresh delayed");
    await expect(card).toContainText("1 / 2 up");
    await shot("delayed");
    await button("Server monitor").click();
    await button("Refresh Prometheus").click();
    await p.getByText("2 of 2 scrape targets up", { exact: true }).waitFor();
    await visit("/#home");
    await expect(card).toContainText("2 / 2 up");
    await expect(card).not.toContainText("Refresh delayed");
    await button("Customize Home").click();
    await p.frameLocator('iframe[title="Edit Home in miniature"]').locator('[data-live-id="serverMonitor"]').click();
    await p.locator(".hw-open").click();
    await p.getByText("Failures only", { exact: true }).click();
    await button("Apply").click();
    await button("Done").click();
    await expect(card).not.toContainText("Documents");
    await expect
      .poll(async () => (await get(ep("home-layouts"))).preferences.layout.settings?.serverMonitor)
      .toEqual(["issues"]);
    await p.reload();
    await expect(card).toContainText("File transfers");
    await expect(card).not.toContainText("Documents");
    await expect(card).not.toContainText("Prometheus");
    console.log(
      "Fixtures verified pinned Kuma requests, local scrape counts, stale response, recovery and only failed monitors",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("status-sources.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
