const { run, preload, assert, expect } = require("./harness.cjs");
const { check } = require("./audit.cjs");

// Two independent browser caches against the real temporary service.
// The provider transport rejects every external address outside its fixtures.
run(
  async ({ p, b, visit, button, label, ep, get, post, shot, url, issues }) => {
    const config = {
      source: "github",
      id: crypto.randomUUID(),
      target: "sample/forge",
      label: "Forge",
      enabled: true,
      minutes: 0,
    };
    const path = ep("connections");
    const current = async () => (await get(path)).sources[0];
    const route = "/#integrations/manage%3A" + config.id;
    const initial = (
      await post(path, {
        action: "connect",
        config,
        expectedRevision: null,
        token: "fixture-first",
      })
    ).sources[0];
    assert.equal(initial.error, null);
    assert.equal(initial.auth, "session");
    assert.ok(initial.configRevision);
    await p.addInitScript({ path: require.resolve("axe-core") });
    await visit(route);
    const editor = p.getByRole("dialog");
    await label("Connection name").fill("Unsaved work");
    const writes = [];
    p.on("response", (response) => {
      const r = response.request();
      if (r.method() === "POST" && r.url().endsWith(path)) {
        const { action, expectedRevision } = r.postDataJSON();
        writes.push({ action, expectedRevision, status: response.status() });
      }
    });
    const second = await b.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    const other = await second.newPage();
    other.setDefaultTimeout(12500);
    other.on("pageerror", (e) => issues.push(e.message));
    const next = other.getByRole("dialog");
    await other.goto(url + route);
    await next.getByLabel("Change access", { exact: true }).check();
    await next.getByLabel("API token", { exact: true }).fill("fixture-replacement");
    const replaced = other.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === "POST");
    await next.getByRole("button", { name: "Reconnect", exact: true }).click();
    assert.equal((await replaced).status(), 200);
    assert.equal((await replaced).request().postDataJSON().expectedRevision, initial.configRevision);
    await next.waitFor({ state: "detached" });
    const rebound = await current();
    assert.equal(rebound.auth, "session");
    assert.deepEqual(rebound.config, initial.config);
    assert.notEqual(rebound.configRevision, initial.configRevision);
    // The stale laptop must retain its draft and refuse destructive followups
    // even after React Query picks up the phone's new connection generation.
    await button("Save changes").click();
    await expect(editor).toContainText("This connection changed.");
    await expect(label("Connection name")).toHaveValue("Unsaved work");
    assert.deepEqual(writes, [{ action: "edit", expectedRevision: initial.configRevision, status: 409 }]);
    await expect(button("Disconnect")).toHaveCount(0);
    await expect(button("Discard draft and reload")).toBeInViewport();
    assert.equal(writes.length, 1);
    assert.deepEqual(await current(), rebound);
    assert.deepEqual(await check(p), []);
    await shot("stale-editor");
    await button("Discard draft and reload").click();
    await expect(label("Connection name")).toHaveValue("Forge");
    await label("Connection name").fill("Reviewed forge");
    await button("Save changes").click();
    await editor.waitFor({ state: "detached" });
    const newest = await current();
    assert.equal(newest.config.label, "Reviewed forge");
    assert.notEqual(newest.configRevision, rebound.configRevision);
    assert.deepEqual(writes[1], { action: "edit", expectedRevision: rebound.configRevision, status: 200 });
    // An old second editor must not disconnect the renamed account.
    await other.getByRole("button", { name: "Manage Forge", exact: true }).click();
    await next.getByRole("button", { name: "Disconnect", exact: true }).click();
    await next.getByRole("button", { name: "Confirm disconnect", exact: true }).click();
    await expect(next).toContainText("This connection changed.");
    await expect(next.getByRole("button", { name: "Discard draft and reload" })).toBeInViewport();
    await next.getByRole("button", { name: "Discard draft and reload" }).click();
    await expect(next.getByLabel("Connection name", { exact: true })).toHaveValue("Reviewed forge");
    assert.deepEqual(await current(), newest);
    await second.close();
    console.log(
      "Connection revisions • independent phone and desktop caches, credential replacement, stale save, refreshed draft, disconnect and explicit recovery.",
    );
  },
  { env: { NODE_OPTIONS: preload("connection-recovery-fixtures.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
