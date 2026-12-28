const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { readFileSync } = require("node:fs");
run(async ({ p, visit, button, label, shot, get, post, ep, restart, ready }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  let contacts = 0;
  p.on("request", (r) => {
    if (r.url().includes("never-request.invalid")) contacts++;
  });
  const md = [
    "# Design review",
    "",
    "Notes for the next milestone.",
    "- [ ] Verify keyboard shortcuts",
    "- [ ] Revisit the toolbar",
    "- [x] Measure load time",
    "- [ ] Revisit the toolbar",
    "- [ ] Review copy",
    "",
    "![](https://never-request.invalid/image)",
  ].join("\n");
  await post(ep("task-transfer"), {
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    action: "transfer",
    items: [
      {
        id: crypto.randomUUID(),
        title: "Review copy",
        project: "Orbit",
        dueDate: null,
        meta: {},
        createdAt: new Date().toISOString(),
        completedAt: null,
      },
    ],
  });
  await visit("/#integrations");
  await label("Find integration").fill("obsidian");
  await button("Import Markdown note").click();
  const file = (content) =>
    label("Markdown file").setInputFiles({
      name: "Design review.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(content),
    });
  await file("Bearer synthetic-note-2026");
  await expect(p.getByRole("alert")).toContainText("secret");
  await file(md);
  await expect(p.getByRole("dialog", { name: "Review Markdown" })).toBeVisible();
  await expect(p.getByRole("textbox", { name: "Note text", exact: true })).toHaveValue(md);
  await p.getByRole("combobox", { name: "Project", exact: true }).selectOption("Orbit");
  await label("Record as a project decision").check();
  assert.equal((await get(ep("planner"))).notes.length, 0);
  await p.setViewportSize({ width: 390, height: 844 });
  assert.deepEqual(await check(p), []);
  await shot("review-note");
  await button("Save note").click();
  const saved = p.locator("button.st-note").first();
  await saved.click();
  await button("Review checklist").click();
  const dialog = p.getByRole("dialog", { name: "Checklist to tasks" });
  await expect(dialog).toContainText("2 matches skipped");
  assert.equal(await dialog.getByRole("checkbox").count(), 2);
  await label("Verify keyboard shortcuts").check();
  assert.equal((await get(ep("todos"))).items.length, 1);
  for (const width of [320, 390, 768, 1440]) {
    await p.setViewportSize({ width, height: width < 768 ? 768 : 900 });
    assert.deepEqual(await check(p), []);
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    if (width === 390 || width === 1440) await shot("checklist-" + width);
  }
  await button("Add 1 task").click();
  await expect(dialog).toContainText("added to Orbit");
  await button("Back to note").click();
  await button("Review checklist").click();
  await expect(dialog).toContainText("3 matches skipped");
  await p.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  // A colon is normalized away by the filename formatter. Check the
  // original title too, before any potentially sensitive download begins.
  const title = p.getByRole("textbox", { name: "Title", exact: true });
  const original = await title.inputValue();
  let downloads = 0;
  p.on("download", () => downloads++);
  await title.fill("password:" + "example-only-for-testing");
  await button("Export Markdown").click();
  await expect(p.getByRole("dialog", { name: "Check private information" })).toBeVisible();
  await button("Back to review").click();
  assert.equal(downloads, 0);
  await title.fill(original);
  const [dl] = await Promise.all([p.waitForEvent("download"), button("Export Markdown").click()]);
  assert.equal(readFileSync(await dl.path(), "utf8"), md);
  assert.equal(dl.suggestedFilename(), "Design review.md");
  await button("Close dialog").click();
  await button("Import Markdown").click();
  await file(md);
  await p.getByRole("combobox", { name: "Project", exact: true }).selectOption("Orbit");
  await button("Save note").click();
  await expect(p.getByRole("alert")).toContainText("already saved");
  await button("Close dialog").click();
  await restart();
  await p.reload();
  await ready();
  const tasks = (await get(ep("todos"))).items;
  assert.equal(tasks.length, 2);
  assert(tasks.some((t) => t.title === "Verify keyboard shortcuts" && t.project === "Orbit"));
  const state = (await get(ep("planner"))).notes;
  assert.equal(state.length, 1);
  assert(state[0].data.decision);
  assert.equal(state[0].data.body, md);
  assert.equal(contacts, 0);
  console.log(
    "Note review, disabled embeds, task selection, duplicates, unmodified Markdown, restart and keyboard access verified.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
