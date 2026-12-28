const { run, assert, expect } = require("./harness.cjs");
const { readFileSync } = require("node:fs");
const { check } = require("./audit.cjs");
run(async ({ p, visit, ready, button, label, ep, get, shot, restart }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  await visit("/#tasks");
  await button("Task files").click();
  const modal = p.getByRole("dialog");
  const choose = (text, name = "input.csv") =>
    label("CSV or Atlas JSON").setInputFiles({
      name,
      buffer: Buffer.from(text),
      mimeType: name.endsWith("csv") ? "text/csv" : "application/json",
    });
  await choose("title,minutes\nTask,broken");
  await expect(modal.getByRole("alert")).toContainText("minutes");
  const rows =
    'title,project,minutes,labels,description,due_date,time\r\n"Read, then sign",Orbit,40,book;review,"Notes\r\ngo here",2027-01-03,09:45\r\nCall team,Orbit,15,meeting,Go,,,'.slice(
      0,
      -1,
    );
  await choose(rows);
  await expect(modal.getByRole("status")).toContainText("2 new tasks");
  assert.equal((await get(ep("todos"))).items.length, 0);
  await p.setViewportSize({ width: 320, height: 680 });
  assert.deepEqual(await check(p), []);
  assert(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
  await shot("import");
  await button("Import 2 tasks").click();
  await expect(modal.getByRole("status")).toContainText("imported");
  await choose(rows);
  await expect(modal.getByRole("status")).toContainText("2 duplicates skipped");
  const download = async (kind) => {
    const [file] = await Promise.all([p.waitForEvent("download"), button("Export " + kind).click()]);
    return readFileSync(await file.path(), "utf8");
  };
  const csv = await download("CSV");
  assert(csv.includes('"Read, then sign"'));
  const json = await download("JSON");
  const data = JSON.parse(json);
  assert.match(data.items[0].meta.description, /Notes/);
  const omit = p.getByRole("checkbox", { name: "Include task descriptions" });
  await omit.uncheck();
  await expect(modal).toContainText("Descriptions are omitted");
  const cleanJSON = JSON.parse(await download("JSON"));
  assert.equal(cleanJSON.items[0].meta.description, "");
  assert(!(await download("CSV")).includes("Notes"));
  await omit.check();
  assert.match(JSON.parse(await download("JSON")).items[0].meta.description, /Notes/);
  assert.equal(data.items.length, 2);
  assert.equal(data.items[0].meta.minutes, 40);
  await choose(json, "input.json");
  await expect(modal.getByRole("status")).toContainText("2 duplicates skipped");
  await restart();
  await p.reload();
  await ready();
  await expect(button("Edit Read, then sign")).toBeVisible();
  await label("Task view").selectOption("inbox");
  await button("Task files").click();
  await p.getByLabel("Only this view").check();
  await expect(button("Export JSON")).toBeDisabled();
  console.log(
    "CSV and JSON transfer, phone-sized preview, rejection, duplicate protection, filtered export and restart confirmed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
