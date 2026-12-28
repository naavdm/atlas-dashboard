const { run, expect, scratch, assert } = require("./harness.cjs");
const { join } = require("node:path");
const home = join(scratch, "claw");
run(
  async ({ p, visit, button, label, shot, get, ep, ready, restart }) => {
    await (await import("../tests/openclaw-fixture.mjs")).makeOpenClaw(home);
    await visit("/#integrations");
    await button("Connect OpenClaw").click();
    await label("Keep local result history").check();
    await button("Connect and check").click();
    await p.getByText(/2 of 3 runs with token totals/).waitFor();
    const source = (await get(ep("connections"))).sources[0];
    assert.equal(source.observations.length, 3);
    await visit("/#automations");
    await p.getByText("Release checks", { exact: true }).click();
    await expect(p.getByRole("dialog")).toContainText("1 of 2 · 50%");
    await expect(p.getByRole("dialog")).toContainText("913 tokens");
    await shot("openclaw");
    await p.getByText("Inspect usage", { exact: false }).click();
    await label("Group by").selectOption("job");
    await p.locator(".st-rank").filter({ hasText: "Release checks" }).waitFor();
    await restart();
    await visit("/#integrations");
    await button("Refresh OpenClaw").click();
    await p.getByText(/2 of 3 runs with token totals/).waitFor();
    await button("Manage OpenClaw").click();
    await button("Disconnect").click();
    await button("Confirm disconnect").click();
    await button("Connect OpenClaw").waitFor();
    console.log(
      "OpenClaw schedules, usage links, history, restart and removal in an isolated profile passed",
    );
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
