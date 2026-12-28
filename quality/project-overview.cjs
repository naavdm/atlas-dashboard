const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, label, post, ep, get, ready, restart, shot }) => {
  await post(ep("planner"), {
    expectedRevision: 0,
    requestId: id(),
    change: {
      action: "usage",
      data: {
        id: id(),
        provider: "Test",
        model: "Engine",
        agent: "QA",
        project: "Orbit",
        session: "alpha",
        input: 120,
        output: 90,
        cacheRead: 2,
        cacheWrite: 0,
        reasoning: 2,
        at: new Date().toISOString(),
        kind: "billed",
        cost: 6.25,
      },
    },
  });
  await visit("/#projects");
  await button("New project").click();
  await label("Project name").fill("Orbit");
  await label("Planned hours").fill("25");
  await label("AI budget in USD").fill("50");
  await button("Save project").click();
  await expect(p.getByLabel("Project AI budget used")).toHaveAttribute("value", "12.5");
  await button("Add note").click();
  await label("Title").fill("Release protocol");
  await label("Note text").fill("Isolated browser");
  await button("Save note").click();
  await button("Release protocol").waitFor();
  await button("Time logged").click();
  await expect(label("Filter project")).toHaveValue("Orbit");
  await button("Log time").click();
  await p.getByRole("textbox", { name: "Activity", exact: true }).fill("Review");
  await label("Minutes").fill("60");
  await button("Save entry").click();
  await p.getByRole("dialog").waitFor({ state: "detached" });
  await p.goBack();
  await expect(label("Planned hours used")).toHaveAttribute("value", "4");
  await button("AI usage").click();
  await p.getByText("1 record", { exact: true }).first().waitFor();
  await button("All time").waitFor();
  await p.keyboard.press("Control+k");
  await p.getByRole("searchbox", { name: "Search Atlas" }).fill("Quick capture");
  await p.getByRole("dialog").getByRole("button", { name: "New task", exact: true }).click();
  await expect(label("Task title")).toHaveValue("Quick capture");
  await button("Create task").click();
  await p.getByRole("dialog").waitFor({ state: "detached" });
  await p.keyboard.press("Control+k");
  await p.getByRole("searchbox", { name: "Search Atlas" }).fill("Thought");
  await p.getByRole("dialog").getByRole("button", { name: "New note", exact: true }).click();
  await expect(label("Title")).toHaveValue("Thought");
  await button("Save note").click();
  await p.getByRole("dialog").waitFor({ state: "detached" });
  await restart();
  assert.equal((await get(ep("todos"))).items[0].title, "Quick capture");
  assert.equal((await get(ep("planner"))).notes.length, 2);
  console.log("Per-project budget, note links, time and usage filters and typed search capture passed.");
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
