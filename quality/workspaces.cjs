const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, b, url, visit, button, label, post, ep, get, ready, restart, shot }) => {
  await post(ep("todos"), {
    action: "create",
    title: "Original task",
    id: id(),
    requestId: id(),
    project: "",
    dueDate: null,
    expectedRevision: 0,
  });
  await visit("/#settings");
  await p.getByLabel("Text size").selectOption("large");
  await button("New workspace").click();
  await label("New workspace name").fill("Isolated");
  await p.getByRole("combobox", { name: "Starting layout" }).selectOption("daily");
  await button("Create and open").click();
  await expect(p.locator(".atlas-local-brand")).toContainText("Isolated", { timeout: 15000 });
  await ready();
  await p.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect(p.getByText("No tasks in this view")).toBeVisible();
  await p.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(p.getByLabel("Text size")).toHaveValue("normal");
  await button("Archive Atlas test").click();
  await p.getByText(/Archived · 1/).click();
  await button("Unarchive").click();
  await button("Open Atlas test").click();
  await button("Switch workspace").click();
  await expect(p.locator(".atlas-local-brand")).toContainText("Atlas test", { timeout: 15000 });
  await ready();
  await restart();
  await visit("/#tasks");
  await button("Edit Original task").waitFor();
  await p.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(p.getByLabel("Text size")).toHaveValue("large");
  await button("Open Isolated").waitFor();
  console.log("New workspace, archival, separate preferences, switch and reload passed");
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
