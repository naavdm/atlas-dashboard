const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
run(
  async ({ p, visit, button, label, shot, post, ep, get, ready, restart }) => {
    const today = await p.evaluate(() => new Date().toLocaleDateString("en-CA"));
    const tomorrow = await p.evaluate(() => new Date(Date.now() + 86400000).toLocaleDateString("en-CA"));
    const revision = 0;
    await post(ep("todos"), {
      action: "create",
      title: "Add homepage",
      project: "Orbit",
      dueDate: tomorrow,
      meta: { tags: ["design"] },
      id: id(),
      requestId: id(),
      expectedRevision: 0,
    });
    const state = await post(ep("connections"), {
      action: "connect",
      token: "local-token",
      config: { id: id(), source: "google", target: "", enabled: true, label: "Tasks example", minutes: 15 },
    });
    assert.equal(state.sources[0].error, null);
    await visit("/#tasks");
    await label("More task views").selectOption("tomorrow");
    await button("Select tasks").click();
    await label("Select Add homepage").check();
    await p.getByRole("combobox", { name: "Change", exact: true }).selectOption("plan:today");
    await button("Apply to 1").click();
    await button("Select tasks").waitFor();
    await button("My Day").click();
    await button("Filters").click();
    await p.getByRole("combobox", { name: "Label", exact: true }).selectOption("design");
    await button("Edit Add homepage").waitFor();
    await label("More task views").selectOption("timeline");
    await p.locator(".st-task-groups").getByText("Add homepage", { exact: true }).waitFor();
    await label("More task views").selectOption("projects");
    await p.locator(".st-task-groups h3").filter({ hasText: "Orbit" }).waitFor();
    await label("More task views").selectOption("connected");
    await p.getByText("Review type scale", { exact: true }).waitFor();
    await button("Calendar").click();
    const layer = p
      .getByRole("group", { name: "Agenda layers" })
      .getByText("Connected tasks", { exact: true });
    await layer.click();
    await p.locator("button.cal-open").filter({ hasText: "Review type scale" }).click();
    await button("Copy to Tasks").click();
    const modal = p.getByRole("dialog");
    await modal
      .getByRole("button", { name: /Save|Create|Add task/ })
      .last()
      .click();
    await p.getByText("Copied", { exact: true }).waitFor();
    await button("Calendar").click();
    await p.getByRole("checkbox", { name: "Complete Review type scale", exact: true }).waitFor();
    assert.equal(await p.locator("button.cal-open").filter({ hasText: "Review type scale" }).count(), 1);
    await restart();
    await p.reload();
    await ready();
    const data = await get(ep("todos"));
    assert.equal(data.items.filter((t) => t.title === "Review type scale").length, 1);
    assert.equal(data.items.find((t) => t.title === "Add homepage").meta.planned, today);
    assert.equal(data.items.find((t) => t.title === "Add homepage").dueDate, tomorrow);
    console.log(
      "My Day, bulk planning, timeline, grouped projects, connected list, filtering, overlay and copy deduplication survived restart",
    );
  },
  { env: { NODE_OPTIONS: require("./harness.cjs").preload("task-sources.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
