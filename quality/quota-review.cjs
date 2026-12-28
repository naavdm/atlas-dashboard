// No account or real CLI. The local Atlas service reads synthetic files inside
// the harness profile. The desktop origin uses an intercepted loopback route.
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");

run(
  async ({ p, visit, ready, button, label, root, companyId, restart, shot, get, url }) => {
    const hour = 3600000,
      day = 24 * hour,
      stamp = Date.now() - 4000;
    const reset = stamp + 3 * hour;
    const key = "atlas.claude.v1:" + companyId;
    const read = (tab = p, name = key) => tab.evaluate((k) => JSON.parse(localStorage.getItem(k)), name);
    const recent = (used) => ({ minutes: 300, used, reset });
    const week = (used) => ({ minutes: 10080, used, reset: stamp + 2 * day });
    const rows = [
      { ...week(88), at: stamp - 6 * day, reset: stamp - 5 * day },
      { ...week(90), at: stamp - 6 * day + hour, reset: stamp - 5 * day },
      { ...week(3), at: stamp - 4 * day + hour },
      { ...week(8), at: stamp - 3 * day },
      { ...week(9), at: stamp - 3 * day + hour },
      { ...week(11), at: stamp - 2 * day },
      ...Array.from({ length: 5 }, (_, i) => ({ ...recent(10 + i * 2), at: stamp - ((5 - i) * hour) / 4 })),
    ];
    const report = (windows, at = Date.now() - 1) =>
      writeFileSync(join(root, "claude-quota.json"), JSON.stringify({ at, windows }), { mode: 0o600 });
    const panel = p.locator(".aq"),
      slider = panel.getByRole("slider");
    const refresh = () => panel.getByRole("button", { name: "Refresh" }).click();
    const reload = async () => {
      await p.reload();
      await ready();
    };
    let connected = true;
    await p.addInitScript({ path: require.resolve("axe-core") });
    // Simulate starting the browser launcher with and without its --claude
    // switch. It is the only mocked field on the regular app origin.
    await p.route("**/api/companies", async (route) => {
      const response = await route.fetch(),
        data = await response.json();
      data[0].quotaSources.claude = connected;
      await route.fulfill({ response, json: data });
    });
    await visit("/#settings");
    await p.evaluate(({ key, rows }) => localStorage.setItem(key, JSON.stringify(rows)), { key, rows });
    writeFileSync(
      join(root, "claude-context.json"),
      JSON.stringify({ at: stamp, capacity: 200000, used: 44 }),
      { mode: 0o600 },
    );
    report([week(99.98), recent(20)], stamp);
    await visit("/");
    await expect(panel.locator(".aq-value")).toContainText("<0.1%");
    await expect(slider).toHaveAttribute("aria-valuemax", "6");
    for (const [width, height] of [
      [1850, 896],
      [390, 844],
    ]) {
      await p.setViewportSize({ width, height });
      await panel.scrollIntoViewIfNeeded();
      await p.evaluate(() => document.fonts.ready);
      const before = await panel.boundingBox();
      await slider.press("Home");
      await slider.press("ArrowRight");
      await slider.press("ArrowRight");
      await expect(slider).toHaveAttribute("aria-valuetext", /after the reset/);
      await expect(panel.locator(".aq-value-detail")).toContainText("After reset");
      assert(Math.abs((await panel.boundingBox()).height - before.height) <= 1);
      await shot("home-" + width);
      await slider.blur();
    }
    await p.setViewportSize({ width: 1440, height: 940 });
    await visit("/#usage");
    await expect(panel.locator(".aq-value")).toContainText("<0.1%");
    await expect(p.getByText("44% used", { exact: true })).toBeVisible();
    await expect(slider).toHaveAttribute("aria-valuemax", "6");
    await expect(slider.locator(".aq-reset")).toHaveCount(1);
    assert(await slider.locator("clipPath path").getAttribute("d"));
    await expect(panel).toContainText("Usage in between is unknown");
    await slider.press("Home");
    await expect(slider).toHaveAttribute("aria-valuetext", /12% remaining/);
    await slider.press("ArrowRight");
    await slider.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuetext", /97% remaining.*after the reset/);
    await expect(panel.locator(".aq-value-detail")).toContainText("after the reset");
    await slider.press("End");
    await expect(slider).toHaveAttribute("aria-valuetext", /<0.1% remaining/);
    await slider.press("PageDown");
    await expect(slider).toHaveAttribute("aria-valuenow", "0");
    await slider.press("PageUp");
    await expect(slider).toHaveAttribute("aria-valuenow", "6");
    await slider.hover({ position: { x: 7, y: 17 } });
    await expect(slider).toHaveAttribute("aria-valuenow", "0");
    await p.mouse.move(2, 2);
    await expect(slider).toHaveAttribute("aria-valuenow", "6");
    for (const [width, height] of [
      [1850, 896],
      [780, 890],
      [390, 844],
      [320, 568],
    ]) {
      await p.setViewportSize({ width, height });
      await p.evaluate(() => document.fonts.ready);
      await panel.scrollIntoViewIfNeeded();
      const geometry = await panel.evaluate((node) => {
        const times = [...node.querySelectorAll(".aq-ticks time")].filter((t) => t.offsetWidth);
        return {
          rows: new Set(times.map((t) => t.offsetTop)).size,
          count: times.length,
          overflow: node.scrollWidth - node.clientWidth,
        };
      });
      assert(
        geometry.rows === 1 && geometry.count >= 2 && geometry.overflow <= 1,
        JSON.stringify({ width, geometry }),
      );
      if (width === 390 || width === 1850) {
        await shot("reset-" + width);
        assert.deepEqual(await check(p), []);
      }
    }
    await slider.tap({ position: { x: 2, y: 12 } });
    await expect(slider).toHaveAttribute("aria-valuenow", "0");
    await p.setViewportSize({ width: 1400, height: 930 });
    const short = panel.getByRole("button", { name: /^5h/ });
    await short.click();
    await expect(panel.locator(".aq-pace")).toContainText("Estimated 56% left");
    await expect(slider).toHaveAttribute("aria-valuetext", /80% remaining/);
    await panel.scrollIntoViewIfNeeded();
    await shot("projection");
    report([week(62)]);
    await refresh();
    await expect(short).toHaveAttribute("aria-pressed", "true");
    await expect(panel).toContainText("wasn’t included");
    await expect(panel).toContainText("Last saved · 5h · 80% remaining");
    await expect(panel.locator(".aq-pace")).toHaveCount(0);
    await expect(slider).toHaveCount(1);
    report([]);
    await refresh();
    await expect(panel).toContainText("Couldn’t read");
    await expect(short).toHaveAttribute("aria-pressed", "true");
    await expect(slider).toHaveCount(1);
    report([recent(22)]);
    await refresh();
    await expect(panel.locator(".aq-pace")).toContainText("points per hour");
    await restart();
    await reload();
    await expect(panel.locator(".aq-pace")).toContainText("points per hour");
    console.log(
      "Two windows, truthful reset and gap, keyboard, touch, pointer, partial snapshot, outage, restart, geometry and axe passed.",
    );

    // The other tab stays open during the entire disconnect and clear.
    const second = await p.context().newPage();
    const other = second.locator(".aq");
    await second.goto(url + "/#usage");
    await expect(other.locator(".aq-pace")).toContainText("points per hour");
    const count = (await read()).length;
    connected = false;
    await reload();
    await expect(panel).toContainText("Connect your coding tools");
    await expect(other.locator(".aq-pace")).toHaveCount(0);
    await expect(other.getByRole("slider")).toHaveCount(0);
    await expect(other).not.toContainText("78%");
    connected = true;
    await reload();
    await expect(panel).toContainText("Waiting for a reading");
    await expect(panel).toContainText("before the reader changed");
    await expect(p.getByText("Waiting for a new helper reading.")).toBeVisible();
    await expect(panel).not.toContainText("78%");
    report([recent(35)]);
    await refresh();
    await expect(panel.locator(".aq-value")).toContainText("65%");
    await expect(panel.locator(".aq-pace")).toHaveCount(0);
    await expect(slider).toHaveCount(0);
    assert.equal((await read()).length, count + 1);
    await other.getByRole("button", { name: "Refresh" }).click();
    await expect(other.locator(".aq-value")).toContainText("65%");
    await expect(other.getByRole("slider")).toHaveCount(0);
    await panel.scrollIntoViewIfNeeded();
    await shot("separate");
    await button("Clear history").click();
    await expect(other.getByRole("button", { name: "Clear history" })).toHaveCount(0);
    await reload();
    await expect(panel.locator(".aq-value")).toContainText("65%");
    assert.equal(await read(), null);
    await second.close();

    // An expired window is not a live number, even before the next 30s clock tick.
    await p.evaluate((id) => {
      const key = "atlas.studio.v1:" + id;
      const prefs = {
        reminders: true,
        reminderItems: ["quota"],
        briefingTopics: ["quota"],
        refresh: "manual",
      };
      localStorage.setItem(key, JSON.stringify(prefs));
      window.dispatchEvent(new StorageEvent("storage", { key }));
    }, companyId);
    report([{ ...recent(99.98), reset: Date.now() + 3200 }]);
    await refresh();
    await expect(panel.locator(".aq-value")).toContainText("<0.1%");
    await expect(panel).toContainText("Window ended", { timeout: 8000 });
    await expect(panel.locator(".aq-value")).toHaveCount(0);
    await button("Notifications").click();
    const notices = p.getByRole("dialog");
    await expect(notices).toBeVisible();
    await expect(notices).not.toContainText("<0.1% left");
    await p.keyboard.press("Escape");
    await visit("/#insights");
    await button("Daily briefing").click();
    await expect(notices).toContainText("No current quota reading");
    await expect(notices).not.toContainText("<0.1% left");
    await p.keyboard.press("Escape");
    await visit("/#settings");
    await button("Back up here").click();
    await label("Backup name").fill("After reader change");
    await button("Create recovery point").click();
    await p.getByText("Recovery point saved and checked.").waitFor();
    await p.getByText("Data on this device", { exact: true }).click();
    await button("Clear quota history").click();
    await button("Clear data").click();
    assert.equal(await read(), null);
    await button("Restore").click();
    await p.getByRole("dialog").getByRole("checkbox").check();
    await Promise.all([p.waitForEvent("load"), button("Restore workspace").click()]);
    await ready();
    const restored = (await get("/api/companies"))[0].id;
    assert.notEqual(restored, companyId);
    assert.equal(await read(p, "atlas.claude.v1:" + restored), null);
    report([recent(20)], stamp);
    await visit("/#usage");
    await expect(panel).toContainText("Waiting for a reading");
    await expect(slider).toHaveCount(0);
    assert.equal(await read(p, "atlas.claude.v1:" + restored), null);
    console.log(
      "Changed launcher flags, stale context, two tabs, device clear, same report on reload, expiration and recovery separation passed.",
    );
    // A running browser tab may outlive a launcher restart with the reader
    // disabled. Only an authoritative "off" response should start a new chart.
    const endpoint = "**/api/workspace/atlas/owner/claude-quota/**";
    report([recent(14)]);
    await refresh();
    await expect(panel.locator(".aq-value")).toContainText("86%");
    await p.route(endpoint, (route) => route.fulfill({ json: { status: "off" } }), { times: 1 });
    await refresh();
    await expect(panel).toContainText("Reader disconnected");
    await reload();
    await expect(panel).toContainText("Waiting for a reading");
    await expect(panel).not.toContainText("86%");

    // A delayed response may arrive after an account switch with a server
    // timestamp newer than the switch. The request belongs to the old reader.
    let release;
    const pending = new Promise((done) => {
      release = done;
    });
    await p.route(
      endpoint,
      async (route) => {
        await pending;
        await route.fulfill({ json: { status: "ready", at: Date.now(), windows: [recent(91)] } });
      },
      { times: 1 },
    );
    await Promise.all([p.waitForRequest(endpoint), refresh()]);
    const sibling = await p.context().newPage();
    await sibling.goto(url + "/#integrations/quota");
    const modal = sibling.getByRole("dialog", { name: "AI quota setup" });
    await modal.getByRole("button", { name: "Claude Code", exact: true }).click();
    await modal.getByText("Switching accounts?", { exact: true }).click();
    await modal.getByRole("button", { name: "Start a new chart" }).click();
    await expect(modal).toContainText("New chart started");
    release();
    await expect(panel.getByRole("button", { name: "Refresh" })).toBeEnabled();
    await expect(panel).toContainText("Waiting for a reading");
    await expect(panel).not.toContainText("9% remaining");
    await sibling.close();
    assert(!(await read(p, "atlas.claude.v1:" + restored)).some((row) => row.used === 91));
    console.log(
      "Disabled reader on an open page and a delayed response across a separate tab's account switch stayed isolated.",
    );
    // Manual allowances are workspace records. They use their own precision
    // and persist when a separate automatic provider's history is cleared.
    await button("Add manual allowance").click();
    const manual = p.getByRole("dialog", { name: "Add manual allowance" });
    await manual.getByLabel("Plan or provider").fill("Personal meter");
    await manual.getByLabel("Remaining (%)").fill("0.04");
    await manual.getByLabel("Measured at").fill(new Date(Date.now() - hour).toISOString().slice(0, 16));
    await manual.getByRole("checkbox").check();
    await button("Save reading").click();
    await expect(panel.locator(".aq-value")).toContainText("0.04%");
    await panel.getByRole("button", { name: "Log reading" }).click();
    await p.getByRole("dialog", { name: "Log allowance" }).getByLabel("Remaining (%)").fill("0.02");
    await button("Save reading").click();
    await expect(panel.locator(".aq-value")).toContainText("0.02%");
    await slider.press("Home");
    await expect(slider).toHaveAttribute("aria-valuetext", /0\.04% remaining/);
    await slider.press("End");
    await expect(slider).toHaveAttribute("aria-valuetext", /0\.02% remaining/);
    await label("Quota provider").selectOption("claude");
    await expect(panel).toContainText("Waiting for a reading");
    await button("Clear history").click();
    await label("Quota provider").selectOption({ label: "Manual · Personal meter" });
    await reload();
    await expect(panel.locator(".aq-value")).toContainText("0.02%");
    await expect(slider).toHaveAttribute("aria-valuemax", "1");
    console.log("Manual allowance, precision, provider isolation and reloading passed.");
    await nativeSetup({ p, url, ready, report, recent, shot });
  },
  { env: { ATLAS_CLAUDE: "1" }, touch: true, timezoneId: "UTC" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

async function nativeSetup({ p, url, ready, report, recent, shot }) {
  // Real sandbox preload and request path, mock IPC and OS prompts. All
  // https://atlas.invalid/ traffic is fulfilled by the local test service.
  let enabled = true,
    cancel = true,
    reads = 0;
  const preload = readFileSync(join(__dirname, "../desktop/preload.cjs"), "utf8");
  await p.exposeFunction("quotaAction", (channel, action) => {
    assert.equal(channel, "atlas-quota-access");
    assert.equal(action, enabled ? "claude-disconnect" : "claude-connect");
    if (cancel) {
      cancel = false;
      return "canceled";
    }
    enabled = !enabled;
    return "changed";
  });
  await p.addInitScript({
    content:
      "(function(require) {\n" +
      preload +
      "\n})(() => ({" +
      "contextBridge:{exposeInMainWorld(name, value){window[name] = value}}," +
      "ipcRenderer:{on(name, call){if(name==='atlas-quota-changed')window.quotaCallback=call}," +
      "send(){},async invoke(channel,action){const status=await window.quotaAction(channel,action);" +
      "if(status==='changed')window.quotaCallback({},'claude',action==='claude-connect');" +
      "return status;}}}));",
  });
  await p.route("https://atlas.invalid/**", async (route) => {
    const req = route.request(),
      target = new URL(req.url());
    if (target.pathname.includes("/claude-quota/")) {
      assert(enabled);
      reads++;
    }
    const reply = await fetch(url + target.pathname + target.search, {
      method: req.method(),
      // Forward the renderer's actual version through this test-only desktop bridge.
      headers: {
        Origin: url,
        "Content-Type": "application/json",
        ...(req.method() === "POST" ? { "X-Atlas-Client": req.headers()["x-atlas-client"] || "" } : {}),
      },
      redirect: "manual",
      body: req.postDataBuffer(),
    });
    let body = Buffer.from(await reply.arrayBuffer());
    if (target.pathname === "/api/companies") {
      const data = JSON.parse(body);
      data[0].quotaSources.claude = enabled;
      body = Buffer.from(JSON.stringify(data));
    }
    await route.fulfill({
      status: reply.status,
      contentType: reply.headers.get("content-type") || "application/octet-stream",
      body,
    });
  });
  report([recent(23)]);
  await p.goto("https://atlas.invalid/#integrations/quota");
  await ready();
  const dialog = p.getByRole("dialog", { name: "AI quota setup" });
  const action = (name) => dialog.getByRole("button", { name, exact: true });
  await action("Claude Code").click();
  const read = action("Check Claude Code limits"),
    disconnect = action("Disconnect Claude Code");
  await expect(disconnect).toBeVisible();
  assert.equal(await p.evaluate(() => window.atlasQuota.change()), "unavailable");
  assert.equal(reads, 0);
  await read.click();
  await expect(dialog).toContainText("77% remaining");
  await disconnect.click();
  await expect(dialog).toContainText("Canceled.");
  await expect(dialog).toContainText("77% remaining");
  await disconnect.focus();
  await p.keyboard.press("Enter");
  await expect(action("Connect Claude Code")).toBeVisible();
  await expect(dialog).not.toContainText("77% remaining");
  await action("Connect Claude Code").click();
  await expect(read).toBeVisible();
  assert.equal(reads, 1);
  await read.click();
  await expect(dialog).toContainText("Waiting for a new window");
  report([recent(99.98)]);
  await read.click();
  await expect(dialog).toContainText("<0.1% remaining");
  await dialog.getByText("Switching accounts?", { exact: true }).click();
  await action("Start a new chart").click();
  await expect(dialog).toContainText("New chart started.");
  await expect(dialog).not.toContainText("<0.1%");
  await read.click();
  await expect(dialog).toContainText("Waiting for a new window");
  await shot("new-chart");
  assert.deepEqual(await check(p), []);
  report([recent(0.02)]);
  await read.click();
  await expect(dialog).toContainText(">99.9% remaining");
  await action("Open AI Usage").click();
  await expect(p.locator(".aq-value")).toContainText(">99.9%");
  await expect(p.locator(".aq-pace")).toHaveCount(0);
  console.log(
    "Desktop renderer, preload activation, simulated IPC cancellation, disconnect, reconnect, explicit chart separation, privacy, precision and new reading passed.",
  );
}
