const { run, preload, expect, assert, scratch } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { mkdtempSync, mkdirSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const home = mkdtempSync(scratch + "/recheck-");
mkdirSync(home + "/.codex");
const db = new DatabaseSync(home + "/.codex/state_5.sqlite");
db.exec(
  "CREATE TABLE threads (id, model_provider,cwd,model,tokens_used,updated_at, title, first_user_message);",
);
db.prepare("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)").run(
  "fixture",
  "example",
  "/project/forge",
  "engine",
  250,
  Math.floor(Date.now() / 1000),
  "private title",
  "private prompt",
);
db.close();
run(
  async ({ p, visit, button, label, get, ep, shot }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    await visit("/#integrations/connect%3Awakatime");
    await label("API token").fill("fixture_temporary");
    await button("Connect and check").click();
    await p
      .getByRole("dialog")
      .getByText(/^Next check available/)
      .waitFor();
    await expect(button("Check again")).toBeDisabled();
    await shot("retry-limited");
    assert.deepEqual(await check(p), []);
    await expect(button("Check again")).toBeEnabled({ timeout: 7500 });
    await button("Check again").click();
    await p.getByText("Read verified", { exact: true }).waitFor();
    await expect(p.getByRole("dialog")).toContainText("2 min estimated coding");
    await button("Done").click();
    await p.getByRole("dialog").waitFor({ state: "detached" });
    await visit("/#integrations/connect%3Awakatime");
    await button("Save and check").click();
    await p.getByText("Read verified", { exact: true }).waitFor();
    await button("Review settings").click();
    await label("Change access").check();
    await label("API token").fill("fixture_rejected");
    await p.getByRole("dialog").getByRole("button", { name: "Reconnect", exact: true }).click();
    await p.getByText("Connection needs attention").waitFor();
    const rejected = (await get(ep("connections"))).sources[0];
    assert.equal(rejected.auth, "needed");
    assert.equal(rejected.data, null);
    assert(!JSON.stringify(rejected).includes("private response"));
    await p.getByRole("dialog").getByRole("button", { name: "Reconnect", exact: true }).click();
    await button("Disconnect").click();
    await button("Confirm disconnect").click();
    await p.getByRole("dialog").waitFor({ state: "detached" });
    assert.equal((await get(ep("connections"))).sources.length, 0);
    await visit("/#integrations/connect%3Agithub");
    await label("Owner/repository").fill("https://wrong.example.org/sample/forge");
    await button("Connect and check").click();
    await p.getByText(/Use a github.com repository/).waitFor();
    await label("Owner/repository").fill("https://github.com/Sample/Forge.git");
    await button("Connect and check").click();
    await p.getByText("Read verified", { exact: true }).waitFor();
    assert.equal((await get(ep("connections"))).sources[0].config.target, "sample/forge");
    await button("Done").click();
    await p.getByRole("dialog").waitFor({ state: "detached" });
    await visit("/#integrations/connect%3Acodex");
    await button("Connect and check").click();
    await p.getByText("Read verified", { exact: true }).waitFor();
    await button("Done").click();
    await p.getByRole("dialog").waitFor({ state: "detached" });
    await button("Connect Codex sessions").click();
    const location = p.getByRole("combobox", { name: "Session location" });
    await expect(location).toHaveValue("desktop");
    await button("Close dialog").click();
    await p.getByRole("dialog").waitFor({ state: "detached" });
    await visit("/#integrations/connect%3Acodex");
    await expect(location).toHaveValue("cli");
    await expect(location).toBeDisabled();
    await button("Save and check").click();
    await p.getByText("Read verified", { exact: true }).waitFor();
    assert.equal((await get(ep("connections"))).sources.length, 2);
    console.log(
      "Connection recovery • provider cooldown, account change, rejected access, disconnect, URL correction and Codex duplicate avoidance verified using fixtures.",
    );
  },
  { env: { NODE_OPTIONS: preload("connection-recovery-fixtures.mjs"), ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
