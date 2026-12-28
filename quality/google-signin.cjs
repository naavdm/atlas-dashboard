const { run, assert, expect, preload } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(
  async ({ visit, get, ep, p, button, label, restart, shot }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    await visit("/#integrations");
    const dialog = p.getByRole("dialog");
    const file = (contents) =>
      label("Google Desktop client JSON").setInputFiles({
        name: "client.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(contents)),
      });
    for (const [name, permission, code] of [
      ["Google Tasks", "tasks.readonly", "google"],
      ["Google Calendar", "calendar.events.readonly", "googleCalendar"],
      ["Google Drive", "drive.metadata.readonly", "googleDrive"],
    ]) {
      await button("Connect " + name).click();
      await button("Google sign-in").click();
      const start = button("Start Google sign-in");
      await expect(start).toBeDisabled();
      await file({ web: { client_id: "desktop-only" } });
      await start.click();
      await expect(dialog).toContainText("Choose the Desktop app client JSON");
      async function approve() {
        await file({
          installed: {
            client_id: "123456789-testonly.apps.googleusercontent.com",
            client_secret: "google-client-fixture",
            auth_uri: "https://example.invalid",
            token_uri: "https://example.invalid",
          },
        });
        await start.click();
        const link = dialog.getByRole("link", { name: "Open Google sign-in" });
        const target = new URL(await link.getAttribute("href"));
        assert.equal(target.origin, "https://accounts.google.com");
        assert.equal(target.searchParams.get("scope"), "https://www.googleapis.com/auth/" + permission);
        assert(!target.href.includes("google-client-fixture"));
        const endpoint = new URL(target.searchParams.get("redirect_uri"));
        assert.equal(endpoint.hostname, "127.0.0.1");
        endpoint.search = new URLSearchParams({ state: target.searchParams.get("state"), code }).toString();
        return endpoint;
      }
      const first = await approve();
      await button("Cancel sign-in").click();
      await label("Google Desktop client JSON").waitFor();
      await expect
        .poll(async () => {
          try {
            await fetch(first.href);
            return false;
          } catch {
            return true;
          }
        })
        .toBe(true);
      const endpoint = await approve();
      await p.setViewportSize({ width: 320, height: 640 });
      assert(await dialog.evaluate((e) => e.clientWidth >= e.scrollWidth - 1));
      assert.deepEqual(
        (await check(p)).filter((v) => ["serious", "critical"].includes(v.impact)),
        [],
      );
      // Keep the entire test on loopback. Simulate only the provider handoff.
      const callback = await p.context().newPage();
      await callback.goto(endpoint.href);
      await expect(callback.locator("body")).toContainText("Return to Atlas");
      assert.equal(new URL(callback.url()).pathname, "/done");
      assert.equal(new URL(callback.url()).search, "");
      await callback.close();
      await expect(dialog).toContainText("Approved for " + permission, { timeout: 10000 });
      await shot("google-" + code);
      await button("Connect and check").click();
      await dialog.waitFor({ state: "hidden" });
      await p.setViewportSize({ width: 1440, height: 940 });
      await button("Manage " + name).waitFor();
    }
    const rows = await get(ep("connections"));
    assert(
      rows.sources.length === 3 && rows.sources.every((r) => r.auth === "session" && r.renewing && !r.error),
    );
    assert.equal(
      rows.sources.find((r) => r.config.source === "googleCalendar").data.calendar[0].title,
      "Isolated consent calendar",
    );
    assert.equal(
      rows.sources.find((r) => r.config.source === "google").data.items[0].title,
      "Fixture linked by consent",
    );
    assert.doesNotMatch(
      JSON.stringify(rows),
      /google-client-fixture|isolated-token-|isolated-renew-|googleusercontent/,
    );
    await restart();
    await p.reload();
    await expect(button("Reconnect")).toHaveCount(3);
    await button("Manage Google Calendar").click();
    await button("Start Google sign-in").waitFor();
    await button("API token").click();
    await label("API token").waitFor();
    console.log(
      "Three Google reader permissions, invalid config, cancel, local callback, 320px, authority boundaries and session-only restart passed with a simulated provider.",
    );
  },
  { env: { NODE_OPTIONS: preload("google-local.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
