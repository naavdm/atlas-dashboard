const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { readFile } = require("node:fs/promises");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, label, get, post, ep, ready, shot, restart, url }) => {
  const remote = [];
  p.on("request", (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(url + "/")) remote.push(1);
  });
  await p.addInitScript({ path: require.resolve("axe-core") });
  const project = {
    name: "Orbit",
    release: "Aurora 1.0",
    target: null,
    color: "mint",
    cover: null,
    repository: "",
    links: [],
    milestones: [
      { title: "Build the package", weight: 3, done: true },
      { title: "Update docs", weight: 1, done: false },
    ],
    tracking: { method: "weighted" },
  };
  await post(ep("projects"), {
    action: "saveProject",
    requestId: id(),
    expectedRevision: 0,
    previous: null,
    project,
  });
  await visit("/#projects/Orbit");
  await button("Release log").click();
  const dlg = p.getByRole("dialog", { name: "Release log" });
  await expect(dlg).toContainText("0 releases");
  await button("Record release").click();
  await expect(label("Release name")).toHaveValue("Aurora 1.0");
  await label("Release notes").fill(
    "Shipped a faster importer and keyboard access.\nValidated the desktop package.",
  );
  await p.keyboard.press("Escape");
  await button("Keep editing").click();
  await expect(p.getByRole("textbox", { name: "Release notes", exact: true })).toHaveValue(/faster importer/);
  const review = async () => {
    assert(await p.locator("dialog[open]").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    assert.deepEqual(
      (await check(p)).filter((e) => ["critical", "serious"].includes(e.impact)),
      [],
    );
  };
  await review();
  await shot("record");
  await button("Save release").click();
  await expect(dlg).toContainText("Nothing was published");
  await expect(button("Record release")).toBeFocused();
  await dlg.locator("summary").click();
  await expect(dlg).toContainText("75%");
  const orig = (await get(ep("todos"))).releases[0].recorded;
  assert.equal(orig.percent, 75);
  await button("Edit entry").click();
  await label("Release name").fill("Orbit 1.0");
  await button("Save changes").click();
  await expect(dlg).toContainText("Original measurements preserved");
  const [dl] = await Promise.all([p.waitForEvent("download"), button("Export log").click()]);
  const report = await readFile(await dl.path(), "utf8");
  assert(report.includes("Orbit 1.0") && report.includes("75%") && report.includes("keyboard access"));
  await restart();
  await visit("/#tasks");
  await p.keyboard.press("Control+k");
  const field = p.getByRole("searchbox", { name: "Search Atlas" });
  await field.fill("faster importer");
  await field.press("Enter");
  await expect(dlg).toBeVisible();
  await expect(dlg.getByText(/Shipped a faster/)).toBeVisible();
  assert.deepEqual((await get(ep("todos"))).releases[0].recorded, orig);
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [768, 1080],
    [1440, 930],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(120);
    await review();
    if (width === 390 || width === 1440) await shot("log-" + width);
  }
  await button("Edit entry").click();
  await button("Delete").click();
  await button("Confirm delete").click();
  await expect(dlg).toContainText("0 releases");
  await button("Close dialog").click();
  assert.equal((await get(ep("todos"))).releases?.length ?? 0, 0);
  assert.deepEqual(remote, []);
});
