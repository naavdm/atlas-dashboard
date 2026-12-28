const { run, assert, expect } = require("./harness.cjs");
const { mkdtempSync, mkdirSync, writeFileSync } = require("node:fs");
const { randomUUID } = require("node:crypto");
const home = mkdtempSync(require("./harness.cjs").scratch + "/test-follow-");
const folder = home + "/.atlas-agents";
mkdirSync(folder);
const write = (items) =>
  writeFileSync(
    folder + "/work.json",
    JSON.stringify({
      version: 1,
      at: new Date().toISOString(),
      agent: "Test feed",
      status: "Ready",
      tasks: items,
    }),
  );
const first = { id: "t1", title: "Confirm plan", priority: "high", due: "2027-01-03" };
const second = { id: "t2", title: "Run checks", priority: "urgent" };
const config = {
  source: "agentFeed",
  target: "work",
  id: randomUUID(),
  label: "Work",
  minutes: 0,
  enabled: true,
};
run(
  async ({ p, visit, button, label, ep, post, get, restart, ready, shot }) => {
    write([first, second]);
    const connect = () => post(ep("connections"), { action: "connect", config });
    await connect();
    await visit("/#tasks/connected");
    await button("Copy to Tasks").first().click();
    for (const name of ["Follow title", "Follow priority", "Follow due date"]) await label(name).check();
    await button("Create task").click();
    await button("Open copy").waitFor();
    await button("Select multiple").click();
    await label("Select Run checks").check();
    await p.getByLabel("Follow titles and available dates").check();
    await button("Copy 1 to Tasks").click();
    await p.getByText(/1 copied to Tasks/).waitFor();
    assert((await get(ep("todos"))).items.every((t) => t.follow));
    await button("Open").click();
    await button("Edit Confirm plan").click();
    await label("Task title").fill("Personal title");
    write([
      { ...first, title: "Updated", due: "2027-02-20" },
      { ...second, title: "Checked" },
    ]);
    await connect();
    await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await p.getByText(/Another window changed this task/).waitFor();
    await button("Keep my draft").click();
    await button("Save changes").click();
    await button("Edit Personal title").waitFor();
    const t = (await get(ep("todos"))).items.find((t) => t.title === "Personal title");
    assert.equal(t.follow?.fields.includes("title"), false);
    await restart();
    write([{ ...first, title: "Other", priority: "low" }, second]);
    await connect();
    await p.reload();
    await ready();
    await button("Edit Personal title").waitFor();
    await button("Edit Run checks").waitFor();
    await button("Edit Personal title").click();
    await expect(p.getByRole("dialog").getByRole("combobox", { name: "Priority", exact: true })).toHaveValue(
      "low",
    );
    await expect(label("Follow title")).not.toBeChecked();
    await label("Follow priority").uncheck();
    await button("Save changes").click();
    console.log("Follow, batch link, stale edit, owner precedence, automatic refresh and restart checked");
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
