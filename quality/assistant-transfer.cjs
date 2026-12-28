// Portable browser exercise. The separate original-store compatibility check
// uses the very same review command with a backup made by the old tracker.
const { run, expect, assert, scratch } = require("./harness.cjs");
const { DatabaseSync } = require("node:sqlite");
const { join } = require("node:path");
const { readFileSync, statSync, writeFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
run(async ({ companyId, p, get, ep, visit, button, restart, shot }) => {
  const company = crypto.randomUUID();
  const file = join(scratch, "saved." + company + ".projects.sqlite");
  const database = new DatabaseSync(file);
  try {
    database.exec("CREATE TABLE projects (id TEXT PRIMARY KEY, data TEXT NOT NULL)");
    const add = database.prepare("INSERT INTO projects VALUES (?,?)");
    for (const [id, name, focus, lifecycle] of [
      ["design", "Harbour", "main", "active"],
      ["studio", "Studio archive", "side", "paused"],
      ["other", "Unselected project", "main", "active"],
    ]) {
      const project = {
        id,
        name,
        description: "Let people edit without a connection.",
        goal: "Release the offline editor",
        due: "",
        priority: "Normal",
        status: "Active",
        version: 2,
        coordination: {
          visibility: "owner",
          focus,
          lifecycle,
          tracked: true,
          sources: [{ projectId: "private-agent" }],
          aliases: ["Private alias"],
        },
        instructions: "Private instructions",
        projectReview: { summary: "Private review" },
        image: "Private image",
        milestones: [
          { id: "general", title: "Delivery", weight: 1 },
          { id: "beta", title: "Private beta", weight: 3, criteria: "One clean install" },
        ],
        tasks: [
          {
            id: "plan",
            title: "Review the flow",
            criteria: "Record findings",
            weight: 1,
            milestone: "general",
            gate: null,
            state: "Done",
            completedAt: "2025-01-05T05:10:00.000Z",
            due: "",
            priority: "High",
            dependencies: [],
          },
          {
            id: "deliver",
            title: "Try offline edits",
            criteria: "Try on a train",
            weight: 1,
            milestone: "beta",
            gate: 90,
            state: "In progress",
            completedAt: null,
            due: "",
            priority: "High",
            dependencies: ["plan"],
          },
        ],
      };
      add.run(id, JSON.stringify(project));
    }
  } finally {
    database.close();
  }
  const before = readFileSync(file);
  const target = join(scratch, "review.json");
  const prepare = () =>
    spawnSync("python3", ["-I", "-B", "atlas-projects.py", file, companyId, target], { encoding: "utf8" });
  writeFileSync(file + "-wal", "incomplete");
  assert.equal(prepare().status, 1);
  require("node:fs").unlinkSync(file + "-wal");
  const first = prepare();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(prepare().status, 1);
  assert.deepEqual(readFileSync(file), before);
  if (process.platform !== "win32") assert.equal(statSync(target).mode & 0o777, 0o600);
  const raw = readFileSync(target, "utf8");
  assert(!/Private (alias|instructions|review|image)|private-agent/.test(raw));
  const data = JSON.parse(raw);
  const requests = [];
  p.on("request", (r) => {
    if (r.url().includes(ep("assistant")) && r.method() === "POST") requests.push(r.postDataJSON());
  });
  await p.addInitScript({ path: require.resolve("axe-core") });
  await visit("/");
  await button("Atlas assistant").click();
  await button("Agent work").click();
  const panel = p.locator(".aa-transfer");
  await panel.locator("summary").first().click();
  await expect(panel).toContainText(companyId);
  const choose = panel.locator("input[type=file]");
  await choose.setInputFiles({
    name: "wrong.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...data, workspace: crypto.randomUUID() })),
  });
  await expect(panel.getByRole("alert")).toContainText("different workspace");
  await choose.setInputFiles(target);
  await expect(panel).toContainText(company);
  await expect(panel.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await panel.getByLabel(/^Harbour/).check();
  await panel.getByLabel(/^Studio archive/).check();
  await expect(panel).toContainText("Inactive projects add no tasks");
  await expect(panel.getByLabel(/Include .*studio archive/i)).toHaveCount(0);
  await panel.getByText("Review Harbour", { exact: true }).click();
  await expect(panel.getByText("Try offline edits", { exact: false }).first()).toBeVisible();
  await panel.getByText("Review Harbour", { exact: true }).click();
  await panel.getByLabel(/^Include 2 tasks/).check();
  const submit = button("Import 2 projects · 2 tasks");
  await expect(submit).toBeDisabled();
  await panel.getByLabel(/^I checked/).check();
  await expect(submit).toBeEnabled();
  for (const [width, height, label] of [
    [1440, 940, "desktop"],
    [390, 844, "portrait"],
    [320, 640, "small"],
    [844, 390, "landscape"],
  ]) {
    await p.setViewportSize({ width, height });
    await panel.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await expect
      .poll(() =>
        panel.evaluate((el) =>
          [el, el.closest(".aa-scroll")].every((e) => e.scrollWidth <= e.clientWidth + 1),
        ),
      )
      .toBe(true);
    await shot("review-" + label);
    const violations = (await require("./audit.cjs").check(p)).filter((q) =>
      ["serious", "critical"].includes(q.impact),
    );
    assert.deepEqual(violations, []);
  }
  assert.equal(requests.length, 0);
  await submit.click();
  await expect(panel.getByRole("status")).toContainText("Imported 2 projects and 2 tasks");
  assert.equal(requests.length, 1);
  assert(!JSON.stringify(requests).includes("Unselected project"));
  assert.equal(requests[0].command.records[1].tasks.length, 0);
  const saved = await get(ep("todos"));
  assert.equal(saved.projects.length, 2);
  assert.equal(saved.items.length, 2);
  assert.equal(saved.items[1].meta.depends[0], saved.items[0].id);
  await p.goto("about:blank");
  await restart();
  const actual = await get(ep("assistant"));
  const main = actual.brief.projects.find((p) => p.name === "Harbour");
  assert.equal(main.value, 25);
  assert.equal(main.priority, "high");
  assert.equal(main.purpose, undefined);
  assert(actual.brief.projects.find((p) => p.name === "Studio archive").parked);
  await p.setViewportSize({ width: 1440, height: 940 });
  await visit("/#projects/Harbour");
  await expect(p.getByText("Harbour", { exact: true }).first()).toBeVisible();
  await shot("saved-plan");
  await button("Atlas assistant").click();
  await button("Agent work").click();
  await panel.locator("summary").first().click();
  await choose.setInputFiles(target);
  await expect(panel.getByLabel(/^Harbour/)).toBeDisabled();
  await expect(panel.getByLabel(/^Unselected project/)).toBeEnabled();
  await button("Clear selection and file").click();
  await expect(choose).toBeVisible();
  assert.deepEqual(await get(ep("todos")), saved);
  console.log(
    "Private backup, owner preview, four viewports, selection, restart, agenda isolation, tracker and duplicate checks passed.",
  );
});
