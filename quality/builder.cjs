const { run, expect, assert } = require("./harness.cjs");
run(async ({ p, b, visit, button, label, shot, get, post, ep, ready, restart, url }) => {
  const days = await p.evaluate(() =>
    Array.from({ length: 7 }, (_, i) =>
      new Date(Date.now() - (6 - i) * 86400000).toLocaleDateString("en-CA"),
    ),
  );
  await visit("/#widgets");
  await button("Create widget").click();
  const dialog = p.getByRole("dialog"),
    select = (name, value) => dialog.getByRole("combobox", { name, exact: true }).selectOption(value);
  await label("Widget title").fill("New subscribers");
  await select("Data source", "manual");
  await label("Unit").fill("people");
  const csv = "date,value\n" + days.map((day, i) => day + "," + (i + 1)).join("\n");
  await label("Import CSV or JSON").setInputFiles({
    name: "metrics.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await button("Merge into draft").click();
  for (const graph of ["number", "heat", "line", "table", "bar", "ring", "meter", "signal"]) {
    await select("Visualization", graph);
    if (graph === "ring") await label("Target").fill("40");
    await expect(dialog.locator(".st-design-total")).toContainText("28");
  }
  await select("Visualization", "ring");
  await expect(dialog.locator(".st-design-ring")).toContainText("70%");
  await shot("builder");
  await button("Save widget").click();
  await button("Place on Home").click();
  await button("Save").click();
  const widget = p.locator(".ac-customA");
  await expect(widget).toContainText("70%");
  await button("Log New subscribers").click();
  await dialog.locator("input[type=number]").fill("11");
  await button("Replace value").click();
  await expect(widget).toContainText("80%");
  await restart();
  await p.reload();
  await ready();
  await expect(widget).toContainText("80%");
  const state = await get(ep("home-layouts"));
  assert(!JSON.stringify(state).includes("subscribers"));
  assert(!state.preferences.layout.hidden.includes("customA"));
  await button("New subscribers").click();
  await button("Edit widget").waitFor();
  const plan = await get(ep("planner"));
  assert.equal(plan.widgets[0].data.values.length, 7);
  assert.equal(plan.widgets[0].data.values.at(-1).value, 11);
  console.log(
    "Builder visualization previews, CSV, placement, value edits, reload, private layout and serialized widget verified",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
