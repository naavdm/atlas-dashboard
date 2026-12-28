const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: uuid } = require("node:crypto");

run(
  async ({ p, visit, button, label, shot, get, ep, restart, post }) => {
    const main = p.locator("#main-content"),
      dialog = p.getByRole("dialog");
    const source = label("CSV project");
    const destination = label("Atlas project");
    const time = async () => (await get(ep("planner"))).time.map((r) => r.data);
    const create = async (name) =>
      post(ep("projects"), {
        action: "saveProject",
        expectedRevision: (await get(ep("todos"))).revision,
        requestId: uuid(),
        previous: null,
        project: {
          name,
          color: "mint",
          cover: null,
          target: null,
          release: "",
          repository: "",
          links: [],
          milestones: [],
          hourlyRate: 100,
        },
      });
    const inspect = async (rows, trigger = "Import CSV") => {
      await button(trigger).click();
      await label("Time CSV").setInputFiles({
        name: "test.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          ["Activity,Project,Start date,Duration", ...rows.map((r) => r + ",2025-11-16,01:00")].join("\n"),
        ),
      });
      await button("Review entries").click();
      await button("Import selected time").waitFor();
    };
    const save = async () => {
      await button("Import selected time").click();
      await expect(dialog).toHaveCount(0);
    };
    const fits = async () => assert(await dialog.evaluate((el) => el.clientWidth >= el.scrollWidth - 1));

    await create("Orbit");
    await p.setViewportSize({ width: 390, height: 844 });
    await visit("/#projects/Orbit");
    await button("Time logged").click();
    await expect(label("Filter project")).toHaveValue("Orbit");
    const rows = [
      "Test,Orbit",
      "Write,orbit",
      "Report,Other",
      "Read,OtherTime",
      "Pair work,",
      "Review,orbit",
    ];
    await inspect(rows);
    await expect(dialog).toContainText("5 entries outside saved projects");
    await expect(source).toHaveValue("orbit");
    await expect(destination).toHaveValue("keep");
    await expect(dialog).toContainText("orbit · label only");
    await shot("before-choice");
    await fits();
    // Changing a mapping affects only selected entries with this original label.
    await button("Use Orbit for 2 entries").press("Enter");
    await expect(destination).toBeFocused();
    await expect(dialog.getByRole("status")).toContainText("orbit → Orbit · 2 entries");
    await source.selectOption("");
    await destination.selectOption({ label: "Orbit" });
    await expect(dialog.getByRole("status")).toContainText("2 entries outside saved projects");
    await button("Reset choices").tap();
    await expect(destination).toBeFocused();
    await expect(destination).toHaveValue("keep");
    assert.equal((await time()).length, 0);
    await destination.selectOption({ label: "Orbit" });
    await source.selectOption("orbit");
    await destination.selectOption({ label: "Orbit" });
    await dialog.getByRole("checkbox", { name: /^Report/ }).uncheck();
    await expect(dialog).toContainText("1 entry outside saved projects");
    await fits();
    await shot("review");
    await save();
    const imported = await time();
    assert.equal(imported.length, 5);
    assert.equal(imported.filter((e) => e.project === "Orbit").length, 4);
    assert.equal(imported.find((e) => e.title === "Read").project, "OtherTime");
    assert.equal((await get(ep("todos"))).projects.length, 1, "never create a project from a time label");
    await restart();
    await visit("/#projects/Orbit");
    await expect(main).toContainText("4h confirmed");
    await expect(main).toContainText("Estimated time value");
    await expect(main).toContainText("Pair work");
    await button("Time logged").click();
    await p.setViewportSize({ width: 320, height: 780 });
    await inspect([...rows].reverse());
    await expect(dialog).toContainText("5 duplicates skipped");
    await expect(source).toHaveValue("Other");
    await expect(destination).toHaveValue("keep");
    await destination.selectOption({ label: "No project" });
    await fits();
    await save();
    assert.equal((await time()).find((e) => e.title === "Report").project, "");
    await inspect(rows);
    await expect(dialog).toContainText("6 duplicates skipped");
    await expect(button("Import selected time")).toBeDisabled();
    await p.keyboard.press("Escape");

    // A project created by another client after review can turn an unlinked
    // label into a charge against a real project. Nothing may save in this case.
    await inspect(["Old work,New name", "New work,Orbit"]);
    await expect(dialog).toContainText("New name · label only");
    await create("New name");
    await button("Import selected time").click();
    await expect(dialog).toContainText("Project links changed");
    assert.equal((await time()).length, 6);
    await button("Change columns").click();
    await button("Review entries").click();
    await expect(dialog).toContainText("All selected entries linked");
    await save();
    assert.equal((await time()).find((e) => e.title === "Old work").project, "New name");

    // The second entry point has no time page mounted. Verify that even the
    // last label in a full file is available before expanding individual rows.
    await p.setViewportSize({ width: 1280, height: 900 });
    await visit("/#integrations");
    await label("Find integration").fill("hours");
    await inspect(
      Array.from({ length: 500 }, (_, n) => "Line " + n + ",External " + n),
      "Import work time",
    );
    await expect(source.locator("option")).toHaveCount(500);
    await source.selectOption("External 499");
    await destination.selectOption({ label: "Orbit" });
    await expect(dialog.getByRole("status")).toContainText("External 499 → Orbit");
    await fits();
    await shot("full-file");
    await p.keyboard.press("Escape");
    assert.equal((await time()).length, 8);
    console.log(
      "Time CSV project mapping, scope, exclusion, reset, restart, duplicate detection and identity conflict passed",
    );
  },
  { starter: "developer", touch: true },
);
