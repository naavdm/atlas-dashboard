const { run, assert, expect, preload } = require("./harness.cjs");
const { check } = require("./audit.cjs");

run(
  async ({ p, visit, button, label, get, post, ep, restart, shot, ready }) => {
    const layout = await get(ep("home-layouts"));
    const prefs = layout.preferences;
    const names = ["status", "serverMonitor", "services", "commits", "network", "uptime"];
    prefs.layout.hidden = Object.values(prefs.layout.lanes)
      .flat()
      .filter((k) => !names.includes(k));
    prefs.layout.lanes = {
      left: ["status", "network", ...prefs.layout.hidden],
      center: ["serverMonitor", "uptime"],
      right: ["commits", "services"],
    };
    prefs.layout.settings = {
      status: ["links"],
      serverMonitor: ["issues"],
      commits: ["week"],
      services: ["errors"],
    };
    await post(ep("home-layouts"), { expectedRevision: layout.revision, preferences: prefs });
    const configs = {};
    for (const [source, target, label, token] of [
      ["site", "https://status.example.org/health", "Gateway"],
      ["bitbucket", "sample/other", "Mirror"],
      ["github", "sample/check", "Build", "temporary_rejected"],
    ]) {
      const config = {
        id: crypto.randomUUID(),
        source,
        target,
        label,
        enabled: true,
        minutes: 0,
        history: source === "site" || undefined,
      };
      configs[source] = config;
      await post(ep("connections"), { action: "connect", config, token });
    }
    const before = (await get(ep("connections"))).sources;
    assert.equal(before[0].error, null);
    assert.match(before[0].data.summary, /HTTP 503/);
    assert.equal(before[1].data.items.length, 3);
    assert.equal(before[2].auth, "needed");
    assert(!/temporary_rejected|ignore this body/.test(JSON.stringify(before)));
    const writes = [];
    p.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith(ep("connections"))) {
        const { action, id, config } = r.postDataJSON();
        writes.push([action, id ?? config.id]);
      }
    });
    let stale = true;
    await p.route("**/atlas/owner/system/**", (route) =>
      route.fulfill({
        json: {
          at: Date.now() - (stale ? 600000 : 0),
          preview: false,
          cpus: 4,
          platform: "linux",
          uptime: 120,
          cpu: 7,
          network: { adapters: 2, ipv4: 2, ipv6: 1 },
          memory: 16 * 2 ** 30,
          free: 10 * 2 ** 30,
          disk: 512 * 2 ** 30,
          available: 240 * 2 ** 30,
          rss: 48 * 2 ** 20,
        },
      }),
    );
    await p.addInitScript({ path: require.resolve("axe-core") });
    await visit("/");
    const status = p.locator("section.ac-status");
    const gateway = p.locator(".ac-serverMonitor");
    const commits = p.locator(".ac-commits");
    await expect(status).toContainText("2 to check");
    await expect(status).toContainText("HTTP 503");
    await expect(status).not.toContainText("Atlas connected");
    await expect(p.locator(".ac-services")).toContainText("HTTP 503");
    await expect(gateway).toContainText("HTTP 503");
    await expect(gateway).not.toContainText("status.example.org");
    await expect(commits).toContainText("Review changes");
    await expect(commits).toContainText("10 Bitbucket");
    await expect(commits).not.toContainText("Older work");
    await shot("attention");
    stale = false;
    await status.getByRole("button", { name: /Last host check/ }).click();
    await expect(status).toContainText("Atlas connected");
    assert.deepEqual(writes, []);
    await gateway.getByRole("button", { name: /Gateway/ }).click();
    const dialog = p.getByRole("dialog");
    await expect(dialog).toContainText("HTTP 503");
    await expect(dialog).toContainText("HEAD check");
    await expect(button("Recheck monitor")).toBeEnabled();
    await p.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await button("Needs attention 2").click();
    await expect(button("Manage Mirror")).toHaveCount(0);
    await expect(button("Manage Gateway")).toBeVisible();
    await visit("/#activity");
    const connections = p.locator(".st-panel").filter({ has: button("Recheck Gateway") });
    await expect(connections).toContainText("HTTP 503");
    await expect(p.getByText("Website check failed", { exact: false })).toHaveCount(1);
    assert.deepEqual(await check(p), []);
    for (const width of [320, 390, 768, 1440]) {
      await p.setViewportSize({ width, height: width < 600 ? 840 : 960 });
      await button("Recheck Gateway").scrollIntoViewIfNeeded();
      assert(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        "overflow at " + width,
      );
      if (width === 390) await shot("recheck-mobile");
    }
    await button("Recheck Gateway").click();
    await expect(connections).not.toContainText("HTTP 503");
    await expect(connections).toContainText("Connected");
    assert.deepEqual(writes, [["refresh", configs.site.id]]);
    const result = (await get(ep("connections"))).sources[0];
    assert.match(result.data.summary, /HTTP 200/);
    assert.deepEqual(
      result.observations.map((r) => r.result),
      ["success", "failed"],
    );
    await exerciseRepositoryRecovery();

    async function exerciseRepositoryRecovery() {
      await visit("/#integrations/manage%3A" + configs.github.id);
      const reconnect = dialog.getByRole("button", { name: "Reconnect", exact: true });
      await reconnect.click();
      await expect(dialog).toContainText("Enter a replacement token or choose public access.");
      assert.equal(writes.length, 1);
      await label("API token").fill("temporary_entry");
      const publicOption = label("Switch to public access without a token");
      await publicOption.check();
      await expect(label("API token")).toHaveCount(0);
      await publicOption.uncheck();
      await expect(label("API token")).toHaveValue("");
      await label("Change access").uncheck();
      await label("Enable connection").uncheck();
      await button("Save changes").click();
      await dialog.waitFor({ state: "detached" });
      const paused = (await get(ep("connections"))).sources.at(-1);
      assert(!paused.config.enabled);
      assert.equal(paused.auth, "needed");
      await button("Manage Build").click();
      await label("Enable connection").check();
      await publicOption.check();
      await p.setViewportSize({ width: 390, height: 840 });
      assert.deepEqual(await check(p), []);
      await shot("public-choice");
      await reconnect.click();
      await dialog.waitFor({ state: "detached" });
      const linked = (await get(ep("connections"))).sources.at(-1);
      assert.equal(linked.auth, "none");
      assert.equal(linked.error, null);
      assert(linked.data.warnings.includes("Actions unavailable."));
      await button("Needs attention 1").click();
      await expect(p.locator(".st-source-grid")).toContainText("Partial read");
      await expect(button("Manage Build")).toBeVisible();
      await expect(button("Manage Gateway")).toHaveCount(0);
      assert.deepEqual(writes, [
        ["refresh", configs.site.id],
        ["edit", configs.github.id],
        ["connect", configs.github.id],
      ]);
    }

    await p.setViewportSize({ width: 1280, height: 840 });
    await visit("/#home");
    await expect(gateway).toContainText("No failed checks reported");
    await restart();
    await p.reload();
    await ready();
    await expect(gateway).toContainText("Awaiting refresh");
    await expect(gateway).not.toContainText("No failed checks reported");
    await expect(p.locator(".ac-uptime")).toContainText("50% passed");
    await expect(commits).toContainText("Review incomplete history");
    assert.equal(writes.length, 3, "Restart must not request manual monitors.");
    await shot("restart");
    await gateway.getByRole("button", { name: /Gateway/ }).click();
    await label("Connection name").fill("Unsaved");
    await button("Recheck monitor").click();
    await expect(dialog).toContainText("HTTP 503");
    await expect(label("Connection name")).toHaveValue("Unsaved");
    assert.equal((await get(ep("connections"))).sources[0].config.label, "Gateway");
    assert.deepEqual(writes.at(-1), ["refresh", configs.site.id]);
    // A second device opting out of history must not be overwritten by this draft.
    await post(ep("connections"), {
      action: "edit",
      config: { ...configs.site, history: false },
    });
    await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(button("Recheck monitor")).toHaveCount(0);
    await button("Save changes").click();
    await expect(dialog).toContainText("This connection changed.");
    const updated = (await get(ep("connections"))).sources[0];
    assert.equal(updated.config.label, "Gateway");
    assert.equal(updated.config.history, false);
    assert(!updated.observations?.length);
    assert.equal(writes.length, 4);
    await p.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await p.setViewportSize({ width: 320, height: 820 });
    await visit("/#activity");
    let interrupted = false;
    await p.route("**/atlas/owner/connections/**", (route) => {
      if (!interrupted && route.request().method() === "POST") {
        interrupted = true;
        return route.abort("internetdisconnected");
      }
      return route.continue();
    });
    await button("Recheck Gateway").click();
    const lost = connections.getByRole("alert");
    await expect(lost).toContainText("Couldn’t confirm the update");
    await lost.scrollIntoViewIfNeeded();
    await shot("offline");
    assert(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      "Offline feedback fits a phone.",
    );
    assert(
      (await connections.getByText("Gateway", { exact: true }).boundingBox()).height < 48,
      "Offline feedback does not collapse the label to a column of single letters.",
    );
    await p.evaluate(() => window.dispatchEvent(new Event("online")));
    assert.equal(writes.length, 5, "Reconnection must not replay interrupted actions.");
    await button("Recheck Gateway").click();
    await expect(lost).toHaveCount(0);
    await expect(connections).not.toContainText("HTTP 503");
    assert.equal(writes.length, 6);
    assert.match((await get(ep("connections"))).sources[0].data.summary, /HTTP 200/);
    console.log(
      "Status and recovery · failed/outdated checks, local refresh, retained history, public fallback, Bitbucket dates, accessible mobile and restart verified with isolated fixtures.",
    );
  },
  { env: { NODE_OPTIONS: preload("status-recovery-fixtures.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
