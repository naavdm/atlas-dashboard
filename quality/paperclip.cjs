const { run, expect, assert, scratch, preload } = require("./harness.cjs");
const { randomUUID } = require("node:crypto");
run(
  async ({ p, visit, button, label, ep, get, shot, restart }) => {
    await visit("/#integrations");
    await button("Connect Paperclip").click();
    await label("Company ID").fill(randomUUID());
    await p.getByRole("combobox", { name: "Paperclip port", exact: true }).selectOption("3101");
    await label("Read the 30-day company cost summary").check();
    await button("Connect and check").click();
    await button("View directory").click();
    await p.getByText("engineer · Reports to Team lead", { exact: true }).waitFor();
    await p.getByRole("combobox", { name: "Reported status", exact: true }).selectOption("running");
    await expect(p.getByText("Compiler", { exact: true })).toHaveCount(0);
    await button("View company costs").click();
    await p.getByText("Compiler · QA", { exact: true }).waitFor();
    await p.getByText(/1\.37 · 1 matching group/).waitFor();
    await label("Filter company costs").fill("Other");
    await p.getByText(/0 matching groups/).waitFor();
    const data = await get(ep("connections"));
    assert.equal(data.sources[0].data.usage.length, 0);
    await visit("/#integrations");
    await button("Manage Paperclip").click();
    await label("Read the 30-day company cost summary").uncheck();
    await button("Save changes").click();
    await p.getByRole("dialog").waitFor({ state: "hidden" });
    await expect(button("View company costs")).toHaveCount(0);
    await restart();
    await p.reload();
    await button("Refresh Paperclip").click();
    await button("View directory").waitFor();
    const org = (await get(ep("connections"))).sources[0].data.company;
    assert.equal(org.members.length, 2);
    assert.equal(org.costs, undefined);
    console.log(
      "Paperclip fixtures passed. Company hierarchy, status, isolated cost totals, opt out and restart.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("paperclip.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
