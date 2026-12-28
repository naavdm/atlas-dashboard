const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");

run(async ({ p, visit, button, label, post, ep, get, ready, restart, shot }) => {
  const request = (expectedRevision) => ({ expectedRevision, requestId: id() });
  const project = (name) => ({
    name,
    color: "mint",
    cover: null,
    target: null,
    repository: "",
    links: [],
    milestones: [{ title: "Ship", done: false }],
    release: "",
    tracking: { method: "hybrid", hybrid: ["manual", "agent"], manual: 65 },
    directories: [{ key: "f".repeat(64), label: "Laptop" }],
  });
  const create = (name, revision) =>
    post(ep("projects"), {
      ...request(revision),
      action: "saveProject",
      previous: null,
      project: project(name),
    });
  const first = (await create("Orbit", 0)).projects[0];
  const add = (revision, action, data) =>
    post(ep("planner"), {
      ...request(revision),
      change: { action, data: { id: id(), project: "Orbit", ...data } },
    });
  await add(0, "time", {
    at: new Date(Date.now() - 60000).toISOString(),
    kind: "manual",
    minutes: 60,
    title: "Keep this",
  });
  await add(1, "notes", { title: "Keep me", color: "mint", pinned: false, body: "Historical note" });
  await post(ep("todos"), {
    ...request(1),
    action: "create",
    id: id(),
    title: "Keep task",
    project: "Orbit",
    dueDate: null,
  });
  await visit("/#projects/Orbit");
  await p
    .getByText(/Missing evidence/)
    .first()
    .waitFor();
  const importReport = async (observedAt, percent) => {
    if (!(await button("Import report").isVisible())) await p.locator(".project-reports > summary").click();
    await button("Import report").click();
    await label("Report JSON").fill(
      JSON.stringify({
        project: "Orbit",
        agent: "Synthetic evidence",
        summary: "Reviewed milestones",
        evidence: ["Build result"],
        observedAt,
        percent,
      }),
    );
    await button("Add for review").click();
    await label("Approved %").waitFor();
  };
  await importReport("2025-01-03T08:30:00Z", 85);
  await button("Approve").click();
  await p.getByText("75%", { exact: true }).first().waitFor();
  await importReport("2025-01-01T08:30:00Z", 25);
  await p.getByText(/A newer observation is already approved/).waitFor();
  await button("Approve").click();
  await label("Approved %").waitFor({ state: "detached" });
  assert.equal((await get(ep("todos"))).history[0].percent, 75);
  await button("Pin to tracker").click();
  await button("Pinned to tracker").waitFor();
  await button("Time logged").click();
  await expect(label("Filter project")).toHaveValue("Orbit");
  const oldScope = p.url();
  assert(oldScope.includes(first.id));
  await p.goBack();
  await button("Edit project").click();
  const dialog = p.getByRole("dialog");
  await label("Project name").fill("Nova");
  await dialog.locator("summary").filter({ hasText: "More repositories" }).click();
  await p.getByRole("button", { name: /Rename directory label Laptop/ }).click();
  await label("Directory label").fill("Workstation");
  await button("Update label").click();
  await expect(dialog).toContainText("Workstation ·");
  await button("Save project").click();
  await dialog.waitFor({ state: "detached" });
  await button("Edit project").waitFor();
  await button("Pinned to tracker").waitFor();
  const changed = (await get(ep("todos"))).projects[0];
  assert.equal(changed.id, first.id);
  assert.equal(changed.name, "Nova");
  assert.deepEqual(changed.directories, [{ key: first.directories[0].key, label: "Workstation" }]);
  await p.goto(oldScope);
  await ready();
  await expect(label("Filter project")).toHaveValue("Nova");
  await visit("/#projects/Nova");
  await button("Archive project").click();
  await button("Restore project").click();
  await button("Archive project").waitFor();
  await button("Remove project").click();
  await p.getByText(/Archive instead/).waitFor();
  await button("Confirm removal").scrollIntoViewIfNeeded();
  await shot("confirmation");
  await button("Keep").click();
  assert.equal((await get(ep("planner"))).notes[0].data.project, "Nova");
  await p.setViewportSize({ width: 390, height: 844 });
  await button("Remove project").click();
  await button("Confirm removal").scrollIntoViewIfNeeded();
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await shot("confirmation-mobile");
  await button("Confirm removal").click();
  await button("New project").waitFor();
  await p.setViewportSize({ width: 1440, height: 940 });
  const records = await get(ep("planner"));
  assert.equal(records.notes[0].data.project, "");
  assert.equal(records.notes[0].data.body, "Historical note");
  assert.equal(records.time[0].data.project, "");
  assert.equal(records.time[0].data.minutes, 60);
  const state = await get(ep("todos"));
  assert.equal(state.items[0].project, "");
  const fresh = (await create("Nova", state.revision)).projects[0];
  assert.notEqual(fresh.id, first.id);
  await restart();
  await p.goto(oldScope);
  await p.reload();
  await ready();
  await p.getByText(/The selected project is unavailable/).waitFor();
  await expect(label("Filter project")).toHaveValue("");
  await visit("/#projects/Nova");
  await button("Edit project").waitFor();
  await button("Pin to tracker").waitFor();
  await expect(button("Keep me")).toHaveCount(0);
  await visit("/#tasks/project%3AOrbit");
  await p.getByText(/Its task filter was cleared/).waitFor();
  await p.getByText("Keep task", { exact: true }).first().waitFor();
  console.log(
    "Project pin, folder alias, rename, time scope, archive, removal and reuse verified across restart.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
