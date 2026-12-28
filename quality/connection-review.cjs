// Four synthetic saved sources. The fixture emulates the network in process.
const { run, preload, save, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(
  async ({ p, visit, button, post, ep, get, shot, restart }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const configs = {};
    for (const [source, target, label, token] of [
      ["site", "https://status.example.org/health", "Gateway"],
      ["bitbucket", "sample/other", "Mirror"],
      ["github", "sample/check", "Build", "temporary_rejected"],
    ]) {
      const config = { id: crypto.randomUUID(), source, target, label, enabled: true, minutes: 0 };
      configs[source] = config;
      await post(ep("connections"), { action: "connect", config, token });
    }
    const paused = {
      ...configs.site,
      target: "https://status.example.org/staging",
      id: crypto.randomUUID(),
      enabled: false,
      label: "Staging",
    };
    await post(ep("connections"), { action: "connect", config: paused });
    const writes = [];
    p.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith(ep("connections"))) {
        const { action, id } = r.postDataJSON();
        writes.push([action, id]);
      }
    });
    await visit("/#integrations");
    await button("Review connections").click();
    const dialog = p.getByRole("dialog", { name: "Connection review" });
    const row = (name) => dialog.getByRole("article", { name, exact: true });
    await expect(row("Gateway")).toContainText("HTTP 503");
    await expect(row("Gateway")).toContainText("Last successful read");
    await expect(row("Build")).toContainText("Reconnect");
    await expect(row("Staging")).toContainText("Checking is paused");
    await expect(row("Staging").getByRole("button", { name: "Check Staging" })).toHaveCount(0);
    await expect(row("Mirror")).toContainText("Connected");
    await expect(dialog.locator("article").first()).toHaveAccessibleName("Gateway");
    await p.setViewportSize({ width: 1920, height: 1080 });
    await p.waitForTimeout(140);
    await shot("review");
    const violations = await check(p);
    save("axe.json", violations);
    assert.deepEqual(violations, []);
    assert.deepEqual(writes, []);
    await button("Check Gateway").click();
    await expect(row("Gateway")).toContainText("Connected");
    await expect(dialog.locator("article").first()).toHaveAccessibleName("Gateway");
    assert.deepEqual(writes, [["refresh", configs.site.id]]);
    await p.setViewportSize({ width: 354, height: 720 });
    await p.waitForTimeout(120);
    assert(await dialog.evaluate((el) => el.clientWidth >= el.scrollWidth - 1));
    await button("Reconnect Build").click();
    await expect(p.getByRole("dialog")).toHaveAccessibleName("Manage GitHub");
    await p.keyboard.press("Escape");
    await p.goto("about:blank");
    await restart();
    await visit("/#integrations");
    await button("Review connections").click();
    await expect(row("Mirror")).toContainText("None this session");
    await expect(row("Build")).toContainText("Reconnect");
    assert.equal((await get(ep("connections"))).sources.length, 4);
    console.log("Review, one-source retry, reconnect, paused checks, keyboard and restart passed.");
  },
  { env: { NODE_OPTIONS: preload("status-recovery-fixtures.mjs") } },
);
