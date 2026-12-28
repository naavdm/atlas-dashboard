const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, label, get, post, ep, ready, shot, restart, url }) => {
  const outgoing = [];
  p.on("request", (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(url + "/")) outgoing.push("network attempted");
  });
  await p.addInitScript({ path: require.resolve("axe-core") });
  await visit("/#settings");
  await button("Configure with AI").click();
  await p
    .locator("#az-proposal")
    .fill(
      JSON.stringify({ version: 1, aims: ["plan"], create: { tasks: [{ title: "Check translations" }] } }),
    );
  await button("Review plan").click();
  await button("Edit records").click();
  await button("Add task").click();
  const paste = async (field, text) =>
    field.evaluate((el, text) => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type) => (type === "text/plain" ? text : "") },
      });
      if (el.dispatchEvent(event)) throw Error("Default paste was not suppressed.");
    }, text);
  const review = p.getByRole("dialog", { name: "Paste a task list" });
  const text = review.getByLabel("One task per line");
  await paste(
    label("Task 2"),
    "• Check translations\n- [ ] Verify keyboard shortcuts\n[ ] Prepare the notes\n[X] Done already\n- [ ] Refresh test data",
  );
  await expect(text).toContainText("Verify keyboard shortcuts");
  await button("Review tasks").click();
  await expect(review).toContainText("3 of 3 selected");
  await expect(review).toContainText("1 duplicate");
  await expect(review).toContainText("1 completed");
  await review.getByLabel("Refresh test data").uncheck();
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [768, 1080],
    [1440, 940],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(100);
    assert(await review.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    if (width === 390 || width === 1440) {
      await shot("review-" + width);
      assert.deepEqual(
        (await check(p)).filter((e) => ["critical", "serious"].includes(e.impact)),
        [],
      );
    }
  }
  await button("Add to plan").click();
  await expect(label("Task 3")).toHaveValue("Prepare the notes");
  await expect(label("Task 2 in My Day")).toBeChecked();
  await p.keyboard.press("Escape");
  await button("Keep editing").click();
  await expect(label("Task 3")).toHaveValue("Prepare the notes");
  await button("Review records").click();
  assert.equal((await get(ep("todos"))).items.length, 0);
  await button("Exit setup").click();
  await button("Discard draft").click();
  await visit();
  await button("Plan my day").click();
  await button("Plan tomorrow").click();
  await label("Task 1").fill("Read the release log");
  await label("Estimate for task 1 in minutes").fill("15");
  await button("Add another task").click();
  await paste(label("Task 2"), "Read the release log\nTry the beta\n- Write feedback");
  await expect(review.getByLabel("Plan for tomorrow")).toBeChecked();
  await button("Review tasks").click();
  await expect(review).toContainText("2 of 2 selected");
  await button("Add to plan").click();
  await expect(label("Task 3")).toHaveValue("Write feedback");
  await expect(label("Estimate for task 1 in minutes")).toHaveValue("15");
  await p.keyboard.press("Escape");
  const discard = p.getByRole("dialog", { name: "Discard this plan?" });
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Keep editing" }).click();
  await expect(label("Task 3")).toHaveValue("Write feedback");
  await expect(label("Estimate for task 1 in minutes")).toHaveValue("15");
  await p.keyboard.press("Escape");
  await discard.getByRole("button", { name: "Discard plan" }).click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  assert.equal((await get(ep("todos"))).items.length, 0);
  await p.keyboard.press("Control+k");
  const input = p.getByRole("searchbox", { name: "Search Atlas" });
  await input.fill(">paste");
  await input.press("Enter");
  await text.fill("Password: safely-generated-dummy-example");
  await expect(review).toContainText("sign-in secret");
  await expect(text).toHaveValue("");
  await text.fill("Check translations\n1. Prepare the notes\n- [ ] Check translations");
  await review.getByLabel("Plan for today").check();
  await button("Review tasks").click();
  await expect(button("Add 2 tasks")).toBeEnabled();
  await post(ep("todos"), {
    action: "create",
    title: "Check translations",
    project: "",
    dueDate: null,
    requestId: id(),
    id: id(),
    expectedRevision: 0,
  });
  await button("Add 2 tasks").click();
  await expect(review).toContainText(/task list changed/i);
  await button("Edit list").click();
  await button("Review tasks").click();
  await expect(review).toContainText("1 of 1 selected");
  await button("Add 1 task").click();
  await expect(review).toContainText("1 task added");
  await review.getByRole("button", { name: "Done" }).click();
  await restart();
  await visit("/#tasks");
  await ready();
  const tasks = (await get(ep("todos"))).items;
  assert.equal(tasks.length, 2);
  const added = tasks.find((t) => t.title === "Prepare the notes");
  assert(added.meta.planned && !added.dueDate);
  await button("Task files").click();
  await button("Paste a list").click();
  await text.fill("Private draft\nAnother draft");
  await p.keyboard.press("Escape");
  await button("Discard list").click();
  await expect(review).toHaveCount(0);
  assert.equal((await get(ep("todos"))).items.length, 2);
  assert.deepEqual(outgoing, []);
  console.log(
    "List paste, planned work, redaction, explicit review, skipped duplicates, multi-tab stale import and offline restart passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
