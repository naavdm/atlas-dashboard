const { run, assert, expect, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, label, get, post, ep, companyId, shot, ready, restart }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const dialog = p.getByRole("dialog");
  const results = {};
  const audit = async (name) => {
    results[name] = await check(p);
    assert.deepEqual(results[name], []);
    await shot(name);
  };
  const tasks = () => get(ep("todos"));
  const planner = () => get(ep("planner"));
  const change = async (name, previous) => {
    const row = (await tasks()).projects?.find((p) => p.name === previous);
    return post(ep("projects"), {
      requestId: id(),
      expectedRevision: (await tasks()).revision,
      previous,
      action: "saveProject",
      project: row
        ? { ...row, name }
        : {
            name,
            color: "mint",
            cover: null,
            target: null,
            release: "",
            repository: "",
            links: [],
            milestones: [],
          },
    });
  };
  const makeFocus = async () => {
    const count = (await planner()).time.length;
    await p.evaluate(
      ([ws, token]) => {
        localStorage.setItem(
          "atlas.focus:atlas.home.layout.v1:" + ws,
          JSON.stringify({ id: token, remaining: 1500000, duration: 25, until: Date.now() - 1, blocks: [] }),
        );
        window.dispatchEvent(new Event("atlas:focus"));
      },
      [companyId, id()],
    );
    await expect.poll(async () => (await planner()).time.length).toBe(count + 1);
    await expect
      .poll(() =>
        p.evaluate(
          (ws) =>
            localStorage.getItem("atlas.last-focus:" + ws) ===
            JSON.parse(localStorage.getItem("atlas.focus:atlas.home.layout.v1:" + ws)).id,
          companyId,
        ),
      )
      .toBe(true);
  };
  await change("Orbit", null);
  await visit("/#projects/Orbit");
  await button("Add task").click();
  await label("Task title").fill("Unsaved work");
  await change("Nova", "Orbit");
  await button("Create task").click();
  await expect(label("Task title")).toHaveValue("Unsaved work");
  await expect(dialog.getByLabel("Project", { exact: true })).toHaveValue("Nova");
  await expect(dialog).toContainText("was renamed");
  await audit("project-rename");
  await button("Create task").click();
  await expect(dialog).toHaveCount(0);
  assert.equal((await tasks()).items[0].project, "Nova");
  await visit("/#tasks");
  await button("New task").click();
  await label("Task title").fill("Manual work");
  await dialog.getByLabel("Project", { exact: true }).fill("Nova");
  await change("Beta", "Nova");
  await button("Create task").click();
  await expect(dialog.getByLabel("Project", { exact: true })).toHaveValue("Beta");
  await button("Create task").click();
  await expect(dialog).toHaveCount(0);
  const items = (await tasks()).items;
  assert(items.length === 2 && items.every((t) => t.project === "Beta"));
  // Test in-tab background saves independently of the external rename race.
  await p.reload();
  await ready();
  for (const [page, name, title] of [
    ["notes", "note", "Title"],
    ["routines", "routine", "Routine name"],
    ["goals", "goal", "Goal title"],
  ]) {
    await visit("/#" + page);
    await button("New " + name).click();
    await dialog.getByLabel(title, { exact: true }).fill("Independent " + name);
    if (page === "notes") {
      await dialog.getByLabel("Note text").fill("Unsaved work");
      await dialog.getByLabel("Project", { exact: true }).selectOption("Beta");
    }
    if (page === "goals") await dialog.getByLabel("Target", { exact: true }).fill("10");
    await makeFocus();
    await button("Save " + name).click();
    await expect(dialog).toHaveCount(0);
    const d = await planner();
    assert.equal(d[page].length, 1);
    assert.equal(d[page][0].data.title, "Independent " + name);
  }
  const plan = await planner(),
    orig = plan.notes[0].data;
  await visit("/#notes/" + orig.id);
  await dialog.getByRole("textbox", { name: "Note text", exact: true }).fill("Draft I want to keep");
  await post(ep("planner"), {
    requestId: id(),
    expectedRevision: plan.revision,
    change: { action: "notes", data: { ...orig, body: "Separate edit from another client" } },
  });
  await button("Save note").click();
  await expect(dialog).toContainText("The saved note changed");
  await expect(dialog.getByRole("textbox", { name: "Note text", exact: true })).toHaveValue(
    "Draft I want to keep",
  );
  await p.getByText("Review saved version").click();
  await expect(dialog).toContainText("Separate edit from another client");
  await p.setViewportSize({ width: 390, height: 844 });
  await button("Keep my draft").scrollIntoViewIfNeeded();
  await audit("concurrent-note");
  await button("Keep my draft").click();
  assert.equal((await planner()).notes[0].data.body, "Separate edit from another client");
  await button("Save note").click();
  await expect(dialog).toHaveCount(0);
  await restart();
  await p.reload();
  await ready();
  assert.equal((await planner()).notes[0].data.body, "Draft I want to keep");
  assert.equal((await planner()).time.length, 3);
  assert((await tasks()).items.every((t) => t.project === "Beta"));
  save("audit.json", results);
  console.log(
    "Project rename, new task, note, routine, goal and same-record review survived independent edits and restart.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
