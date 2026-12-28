const { run, expect, assert, scratch, preload } = require("./harness.cjs");
run(
  async ({ p, visit, button, label, shot, get, post, ep }) => {
    const layout = await get(ep("home-layouts"));
    const names = ["cloudStorage", "clock", "todos"];
    const prefs = layout.preferences;
    assert(prefs.layout.hidden.includes(names[0]));
    prefs.layout.hidden = Object.values(prefs.layout.lanes)
      .flat()
      .filter((k) => !names.includes(k));
    prefs.layout.lanes = {
      left: ["cloudStorage", ...prefs.layout.hidden],
      center: ["clock"],
      right: ["todos"],
    };
    await post(ep("home-layouts"), { expectedRevision: layout.revision, preferences: prefs });
    await visit("/#home");
    const card = p.locator(".ac-cloudStorage");
    await expect(card).toContainText("Connect a storage account");
    await button("Cloud storage").click();
    for (const name of ["Google Drive", "OneDrive", "Dropbox"]) {
      await button("Connect " + name).click();
      if (name !== "Dropbox") await button("Use an access token").click();
      if (name === "OneDrive") await label("Existing Microsoft Graph drive ID").fill("b!datatest");
      await label("API token").fill("isolated-drive-check");
      await button("Connect and check").click();
      await button("Manage " + name)
        .first()
        .waitFor();
    }
    const { sources } = await get(ep("connections"));
    assert.deepEqual(
      sources.map((s) => s.error),
      [null, null, null],
    );
    assert(sources.every((r) => !r.config.minutes && r.auth === "session"));
    await expect(p.locator("body")).not.toContainText("b!datatest");
    await expect(p.locator("body")).toContainText("25 kB in trash");
    await expect(p.locator("body")).toContainText("500 MB used");
    await visit("/#home");
    await expect(card).toContainText("3.5 GB free");
    await expect(card).toContainText("220 GB free");
    await expect(card).toContainText("4 GB used");
    await expect(card).toContainText("Limit unavailable");
    await expect(card).not.toContainText("500 MB");
    await shot("capacity");
    const wait = 1100 - (Date.now() - sources.find((s) => s.config.source === "oneDrive").checked);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    await button("Cloud storage").click();
    await button("Refresh OneDrive").click();
    await p.getByText("Service returned HTTP 503. Try refreshing later.").first().waitFor();
    await visit("/#home");
    await expect(card).toContainText("Last known");
    await expect(card).toContainText("Refresh delayed");
    await expect(card).toContainText("3.5 GB free");
    await button("Cloud storage").click();
    await button("Refresh OneDrive").click();
    await p.getByText("2.5 GB free", { exact: true }).waitFor();
    await visit("/#home");
    await expect(card).not.toContainText("Last known");
    await expect(card).toContainText("2.5 GB free");
    await button("Customize Home").click();
    await p.frameLocator('iframe[title="Edit Home in miniature"]').locator('[data-live-id="cloudStorage"]').click();
    await p.locator(".hw-open").click();
    await p.getByText("Summary only", { exact: true }).click();
    await button("Apply").click();
    await button("Done").click();
    await expect
      .poll(async () => (await get(ep("home-layouts"))).preferences.layout.settings?.cloudStorage)
      .toEqual(["compact"]);
    await p.reload();
    await expect(card).toContainText("2.5 GB free");
    await expect(card).not.toContainText("Limit unavailable");
    await p.setViewportSize({ width: 320, height: 680 });
    await expect(card).toContainText("220 GB free");
    await shot("compact");
    console.log(
      "Cloud capacity fixtures covered per-account and team storage, missing quota, hidden IDs, delayed refresh, recovery and compact mode.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("drives.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
