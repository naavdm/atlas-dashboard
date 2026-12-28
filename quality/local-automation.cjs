const { run, expect, scratch, preload } = require("./harness.cjs");
run(
  async ({ p, visit, button, label, shot, restart }) => {
    await visit("/#integrations");
    for (const [name, field, value] of [
      ["n8n", "Workflow ID", "release20"],
      ["Home Assistant", "Entity ID", "automation.charging"],
    ]) {
      await button("Connect " + name).click();
      await label(field).fill(value);
      await label("API token").fill("qa-local-token");
      if (name === "n8n") await label("Keep local result history").check();
      await button("Connect and check").click();
      await button("Manage " + name).waitFor();
    }
    await visit("/#automations");
    const tracker = p.getByText("Workflow release20", { exact: true });
    await tracker.click();
    await expect(p.getByRole("dialog")).toContainText("1 of 2 · 50%");
    await expect(p.getByRole("dialog")).toContainText("Activation unknown");
    await p.keyboard.press("Escape");
    await button("Paused").click();
    await expect(tracker).toHaveCount(0);
    await p.getByText("Evening charge", { exact: true }).click();
    await expect(p.getByRole("dialog")).toContainText("without an outcome");
    await p.keyboard.press("Escape");
    await restart();
    await visit("/#integrations");
    await expect(button("Reconnect")).toHaveCount(2);
    console.log(
      "Local service fixtures passed. Latest trigger, unknown activation, known run results and reconnect verified.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("local-automation.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
