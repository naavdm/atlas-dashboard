const { run, expect, assert, save, scratch } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = require("node:fs");
const home = mkdtempSync(scratch + "/day-source-");
mkdirSync(home + "/.atlas-agents", { recursive: true });
const file = home + "/.atlas-agents/planning.json";
const due = new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10);
function update(title) {
  const snapshot = JSON.stringify({
    version: 1,
    at: new Date().toISOString(),
    agent: "Release helper",
    status: "Available",
    tasks: [
      { id: "review", title, due, project: "Client portal", priority: "high", detail: "Private proposal" },
      { id: "confirm", title: "Confirm launch time", project: "Launch" },
      ...Array.from({ length: 10 }, (_, i) => ({
        id: "notes-" + i,
        title: "Review notes for sprint " + (i + 1),
        project: "Archive",
      })),
    ],
  });
  writeFileSync(file, snapshot);
  return snapshot;
}
update("Review prototype");
run(
  async ({ p, visit, button, label, get, ep, shot, restart }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    await visit();
    const dialog = (name) => p.getByRole("dialog", { name, exact: true });
    const plan = dialog("Plan my day");
    const tools = dialog("Tasks from tools");
    const from = () => button("From tools").click();
    const box = (text) => tools.getByRole("checkbox", { name: text });
    const audits = {};
    async function capture(d, name) {
      await p.evaluate(() => document.fonts.ready);
      const layout = await d.evaluate((node) => {
        const list = node.querySelector(".dp-body");
        return [
          node.scrollWidth - node.clientWidth,
          list.scrollWidth - list.clientWidth,
          node.querySelector(".st-actions").getBoundingClientRect().bottom - innerHeight,
        ];
      });
      assert(Math.max(...layout) <= 1, name + " " + layout);
      await shot(name);
      audits[name] = await check(p);
    }
    await button("Plan my day").click();
    await button("Plan tomorrow").click();
    await label("Project name").fill("Launch day");
    await label("Task 1").fill("Draft announcement");
    await label("Estimate for task 1 in minutes").fill("30");
    await from();
    await label("Tool to connect").selectOption("agentFeed");
    await p.setViewportSize({ width: 320, height: 568 });
    await capture(tools, "pick-tool");
    await tools.getByRole("button", { name: "Connect", exact: true }).click();
    await label("Feed name").fill("planning");
    await button("Connect and check").click();
    await button("Done").click();
    await label("Find connected tasks").fill("prototype");
    await box(/Review prototype/).check();
    await capture(tools, "pick-work");
    await button("Use 1 task").click();
    await expect(label("Task 1")).toHaveValue("Draft announcement");
    await expect(label("Project name")).toHaveValue("Launch day");
    await expect(label("Estimate for task 1 in minutes")).toHaveValue("30");
    await expect(plan).toContainText("2 for tomorrow");
    await p.keyboard.press("Escape");
    await button("Keep editing").click();
    await expect(plan).toContainText("Review prototype");
    await expect(plan).toContainText("Launch day for tomorrow");
    assert.deepEqual((await get(ep("todos"))).items, []);
    await button("Import tasks").click();
    await expect(dialog("Task files")).toContainText("immediately");
    await button("Back to plan").click();
    await expect(plan).toContainText("Review prototype");
    const updated = update("Approve prototype");
    await from();
    await tools.getByRole("button", { name: /^Refresh / }).click();
    await expect(tools).toContainText("Review changed tasks");
    await expect(button("Use 1 task")).toBeDisabled();
    await button("Remove outdated picks").click();
    await box(/Approve prototype/).check();
    await box(/Confirm launch time/).check();
    await p.setViewportSize({ width: 1366, height: 840 });
    await capture(tools, "recheck");
    await button("Use 2 tasks").click();
    await button("Remove from plan · Confirm launch time").click();
    await capture(plan, "draft");
    await button("Find time").click();
    await expect(dialog("Find time")).toContainText("Approve prototype");
    await button("Try 30m for 1 without estimates").click();
    await expect(button("Save plan + 2 blocks")).toBeEnabled();
    await button("Save plan + 2 blocks").click();
    await expect(plan).toBeHidden();
    const state = await get(ep("todos"));
    assert.equal(state.revision, 1);
    assert.equal(state.items.length, 2);
    assert(state.items.every((t) => t.project === "Launch day" && t.meta.block.day === t.meta.planned));
    const copy = state.items.find((t) => t.external);
    assert.equal(copy.title, "Approve prototype");
    assert.equal(copy.dueDate, due);
    assert.equal(copy.meta.priority, "high");
    assert.equal(copy.meta.description, "");
    assert.equal(readFileSync(file, "utf8"), updated);
    await button("Done").click();
    await button("Plan my day").click();
    await from();
    await expect(tools).toContainText("already in Tasks");
    await expect(box(/Approve prototype/)).toHaveCount(0);
    await box(/Confirm launch time/).check();
    await button("Use 1 task").click();
    await button("Cancel").click();
    await button("Discard plan").click();
    await restart();
    assert.deepEqual(await get(ep("todos")), state);
    save("audit.json", audits);
    assert.deepEqual(
      Object.values(audits)
        .flat()
        .filter((x) => ["serious", "critical"].includes(x.impact)),
      [],
    );
    console.log(
      "Connected setup, 320px choice, draft safety, reader refresh, one checked plan, cancellation and restart passed.",
    );
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
