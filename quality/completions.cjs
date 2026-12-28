const { run, expect, assert, preload } = require("./harness.cjs");
run(
  async ({ p, visit, button, label, ep, post, get, restart, shot }) => {
    const config = {
      id: crypto.randomUUID(),
      source: "todoist",
      label: "To-do test",
      enabled: true,
      minutes: 0,
      target: "",
    };
    await post(ep("connections"), { action: "connect", config, token: "test-session-only" });
    await visit("/#tasks/connected");
    await button("Copy to Tasks").click();
    await expect(label("Due time")).toHaveValue("09:30");
    await expect(label("Labels")).toHaveValue("writing, design");
    await expect(label("Estimate in minutes")).toHaveValue("45");
    await expect(label("Follow time")).toBeDisabled();
    await label("Follow due date").check();
    await label("Follow time").check();
    await button("Create task").click();
    await button("Open copy").waitFor();
    await button("Manage integrations").click();
    await button("Manage To-do test").click();
    await label("Check recent completions").check();
    await button("Save changes").click();
    await p.getByRole("dialog").waitFor({ state: "detached" });
    const source = (await get(ep("connections"))).sources[0];
    assert.equal(source.data.completions.length, 1);
    await visit("/#tasks/connected");
    await button("Complete locally").waitFor();
    assert.equal((await get(ep("todos"))).items[0].completedAt, null);
    await shot("review");
    await button("Complete locally").click();
    await expect(p.getByText("Marked “Review a draft” done locally.")).toBeVisible();
    await restart();
    assert.equal((await get(ep("todos"))).items[0].completedAt, source.data.completions[0].at);
    console.log("Confirmed task timestamp, local decision, provider privacy and restart verified.");
  },
  { env: { NODE_OPTIONS: preload("source-closed.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
