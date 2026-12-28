const { run, assert, expect } = require("./harness.cjs");
run(
  async ({ p, visit, button, label, get, ep, post, shot }) => {
    await visit();
    await button("Plan my day").click();
    await button("Import tasks").click();
    await label("CSV or Atlas JSON").setInputFiles({
      name: "today.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("title,project\nReview draft,Text\nRead docs,Docs"),
    });
    await button("Import 2 tasks").click();
    await expect(p.getByRole("status").filter({ hasText: "imported" })).toBeVisible();
    await button("Back to plan").click();
    await p.getByRole("dialog").getByRole("checkbox", { name: /Review draft/ }).check();
    await label("Project for new tasks").selectOption("new");
    await label("Project name").fill("Orbit");
    await label("Task 1").fill("Check packaging");
    const calls = [];
    await p.route("**/todos/*", async (r) => {
      if (r.request().method() !== "POST") return r.continue();
      calls.push(r.request().postDataJSON());
      if (calls.length === 1) {
        const res = await r.fetch();
        assert.equal(res.status(), 200);
        return r.abort();
      }
      await r.continue();
    });
    await button("Save plan").click();
    await expect(p.getByRole("dialog")).toHaveCount(0);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], calls[1]);
    const stored = await get(ep("todos"));
    assert.equal(stored.originalDays.length, 1);
    assert.equal(stored.originalDays[0].tasks.length, 2);
    assert.equal(stored.items.length, 3);
    assert.equal(stored.items.find((t) => t.title === "Review draft").project, "Text");
    assert.equal(stored.projects.length, 1);
    await expect(p.locator('.tasks-panel [data-view="day"]')).toContainText("My Day 2");
    await button("Plan my day").click();
    await label("Project for new tasks").selectOption({ label: "Orbit" });
    await label("Task 1").fill("Validate changes");
    await post(ep("todos"), {
      action: "create",
      id: require("crypto").randomUUID(),
      requestId: require("crypto").randomUUID(),
      expectedRevision: stored.revision,
      title: "Other window",
      project: "",
      dueDate: null,
    });
    await button("Save plan").click();
    await expect(p.getByRole("dialog").getByRole("alert")).toContainText("another window");
    await expect(label("Task 1")).toHaveValue("Validate changes");
    await button("Save plan").click();
    await expect(p.getByRole("dialog")).toHaveCount(0);
    assert.equal((await get(ep("todos"))).items.length, 5);
    console.log(
      "CSV to My Day, retained links, lost save acknowledgement and concurrent plan conflict passed",
    );
  },
  { starter: "overview" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
