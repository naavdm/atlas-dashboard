const { run, assert, expect } = require("./harness.cjs");
const { check } = require("./audit.cjs");

// Hold the write at the browser boundary. The first attempt is rejected before
// reaching storage, the next succeeds once. Nobody should edit a discarded draft.
run(async ({ p, visit, button, get, ep, shot, restart, ready }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const dialog = p.getByRole("dialog");
  const field = (name) => dialog.getByLabel(name, { exact: true });
  for (const [page, kind, key, submit, path] of [
    ["notes", "note", "Title", "Save note", "planner"],
    ["tasks", "task", "Task title", "Create task", "todos"],
    ["routines", "routine", "Routine name", "Save routine", "planner"],
    ["goals", "goal", "Goal title", "Save goal", "planner"],
  ]) {
    await p.setViewportSize(page === "tasks" ? { width: 390, height: 844 } : { width: 1280, height: 800 });
    await visit("/#" + page);
    await button("New " + kind).click();
    const input = field(key),
      title = "First " + kind;
    await input.fill(title);
    if (page === "notes")
      await dialog.getByRole("textbox", { name: "Note text", exact: true }).fill("Unsaved work");
    if (page === "goals") await field("Target").fill("10");
    let requests = 0;
    for (const attempt of [1, 2]) {
      let release;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const intercept = async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        requests += 1;
        await gate;
        return attempt === 1
          ? route.fulfill({ status: 422, json: { error: "Couldn’t save." } })
          : route.continue();
      };
      const target = "**" + ep(path);
      await p.route(target, intercept);
      try {
        if (attempt === 1) await input.press("Enter");
        else await button(submit).click();
        await expect.poll(() => requests).toBe(attempt);
        await expect(button("Close dialog")).toBeDisabled();
        assert.equal(await input.isEditable(), false, kind + " title still editable during save");
        assert.deepEqual(
          await dialog
            .locator("form")
            .evaluate((form) =>
              [...form.querySelectorAll("input,textarea,select,button")]
                .filter((el) => !el.matches(":disabled") && !el.readOnly)
                .map((el) => el.tagName),
            ),
          [],
        );
        await expect(dialog.locator('form[aria-busy="true"]')).toHaveCount(1);
        // A second Escape can generate a non-cancelable native close event.
        await p.keyboard.press("Escape");
        await p.keyboard.press("Escape");
        await expect(dialog).toBeVisible();
        if (attempt === 1 && page === "notes") {
          await shot("saving");
          assert.deepEqual(await check(p), []);
        }
      } finally {
        release();
      }
      if (attempt === 1) {
        await expect(input).toBeEditable();
        await expect(input).toBeFocused();
        await expect(input).toHaveValue(title);
        await expect(dialog.locator('[role="alert"]').first()).toBeVisible();
        await input.fill("Final " + kind);
        if (page === "notes") {
          await expect(dialog.getByRole("textbox", { name: "Note text", exact: true })).toHaveValue(
            "Unsaved work",
          );
          await dialog
            .getByRole("textbox", { name: "Note text", exact: true })
            .fill("Revised after the retry");
        }
      } else {
        await expect(dialog).toHaveCount(0);
      }
      await p.unroute(target, intercept);
    }
    assert.equal(requests, 2);
  }
  await restart();
  await p.reload();
  await ready();
  const planner = await get(ep("planner")),
    todos = await get(ep("todos"));
  for (const name of ["note", "goal", "routine"]) {
    assert.deepEqual(
      planner[name + "s"].map((r) => r.data.title),
      ["Final " + name],
    );
  }
  assert.equal(planner.notes[0].data.body, "Revised after the retry");
  assert.deepEqual(
    todos.items.map((r) => r.title),
    ["Final task"],
  );
  console.log(
    "Note, task, routine and goal retained their drafts on a rejected write, accepted only the retry and survived restart.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
