const { run, expect, assert } = require("./harness.cjs");
const { readFileSync } = require("node:fs"),
  { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, shot, post, ep, restart }) => {
  const t = id();
  await post(ep("todos"), {
    action: "create",
    id: t,
    requestId: id(),
    expectedRevision: 0,
    title: "Ship <alpha> [build](https://example.com)",
    project: "Release",
    dueDate: null,
  });
  await post(ep("todos"), { action: "complete", done: true, id: t, requestId: id(), expectedRevision: 1 });
  await post(ep("planner"), {
    expectedRevision: 0,
    requestId: id(),
    change: {
      action: "time",
      data: {
        id: id(),
        kind: "manual",
        at: new Date().toISOString(),
        minutes: 52,
        project: "Release",
        title: "Prepare",
      },
    },
  });
  await visit("/#insights");
  await p.getByText(/You checked off 1 task/).waitFor();
  await button("Topics").click();
  const modal = p.getByRole("dialog");
  await modal.getByLabel("Tasks", { exact: true }).uncheck();
  await button("Done").click();
  await expect(p.getByText(/You checked off 1 task/)).toHaveCount(0);
  await button("Review and export").click();
  await expect(modal).toContainText("52 minutes logged");
  await expect(modal).toContainText("Weekly review");
  await button("Day").click();
  await expect(modal).toContainText("Daily review");
  await button("Previous review").click();
  await expect(modal).toContainText("0 minutes logged");
  await button("Current").click();
  await expect(modal).toContainText("52 minutes logged");
  await shot("review");
  const event = p.waitForEvent("download");
  await button("Export Markdown").click();
  const dl = await event;
  const md = readFileSync(await dl.path(), "utf8");
  assert(
    md.startsWith("# Daily review") &&
      md.includes("Ship \\<alpha\\> \\[build\\](") &&
      md.includes("52 minutes"),
  );
  await p.keyboard.press("Escape");
  await restart();
  await visit("/#insights");
  await p.getByText(/You logged 52 min today/).waitFor();
  await expect(p.getByText(/You finished 1 task today/)).toHaveCount(0);
  await expect(p.getByText(/You checked off 1 task/)).toHaveCount(0);
  console.log("Daily/weekly review, safe markdown output, prior periods, persistent topic preference OK");
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
