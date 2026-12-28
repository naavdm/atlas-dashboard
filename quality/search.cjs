const { run, assert, expect } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID } = require("node:crypto");
run(async ({ p, visit, button, label, ep, post, get, shot, restart }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const create = (action, title, other) => ({
    action,
    data: { id: randomUUID(), title, color: "ocean", ...other },
  });
  const plan = async (change) => {
    const planner = await get(ep("planner"));
    return await post(ep("planner"), { change, expectedRevision: planner.revision, requestId: randomUUID() });
  };
  const test = create("goals", "Étude", {
    target: 20,
    unit: "lessons",
    due: null,
    source: "manual",
    description: "",
    project: "",
    parent: null,
    routine: null,
    archived: false,
  });
  await plan(test);
  await plan(
    create("notes", "Reminder", {
      body: "The proof is in the calibration notes.",
      pinned: false,
      project: "",
    }),
  );
  await plan(create("links", "Lab shortcut", { url: "https://example.org/lab" }));
  await plan(
    create("agents", "Field agent", {
      role: "Science",
      provider: "",
      model: "",
      project: "",
      description: "",
      active: true,
    }),
  );
  await plan(
    create("jobs", "Collect samples", {
      schedule: "Manual",
      agent: "",
      description: "",
      enabled: false,
      next: null,
      history: [],
    }),
  );
  await visit("/#tasks");
  const results = p.getByRole("listbox", { name: "Search results" });
  const search = async (term) => {
    await p.keyboard.press("Control+k");
    const field = p.getByRole("searchbox", { name: "Search Atlas" });
    await expect(field).toBeFocused();
    await field.fill(term);
    await expect(results.getByRole("option").first()).not.toHaveText("No matches");
  };
  const esc = async () => {
    await p.keyboard.press("Escape");
    await p.getByRole("dialog").waitFor({ state: "detached" });
  };
  await search("calibration");
  await expect(results).toContainText("Reminder");
  assert.deepEqual(await check(p), []);
  await p.keyboard.press("Enter");
  await expect(p.getByRole("dialog").locator("textarea")).toHaveValue(/proof is in/);
  assert(!p.url().includes("calibration"));
  await esc();
  for (const [q, path] of [
    ["lab shortcut", "notes/links"],
    ["field agent", "agents"],
    ["collect samples", "automations"],
  ]) {
    await search(q);
    await p.keyboard.press("Enter");
    await expect(p).toHaveURL(new RegExp("#" + path));
    await p.getByRole("dialog").waitFor();
    await esc();
  }
  await search("Todoist");
  await p.keyboard.press("Enter");
  await expect(button("Connect Todoist")).toBeVisible();
  await expect(button("Connect Trello")).toHaveCount(0);
  await search("etude");
  await expect(results.getByRole("option", { selected: true })).toContainText("Étude");
  await button("Goal progress").click();
  const delta = label("Change (lessons)");
  await delta.fill("2");
  await plan({
    action: "progress",
    id: test.data.id,
    day: await p.evaluate(() => new Date().toLocaleDateString("en-CA")),
    value: 3,
  });
  await button("Save measurement").click();
  await button("Use current total").click();
  await expect(p.getByRole("dialog").getByRole("status")).toContainText("5 lessons");
  await button("Save measurement").click();
  await p.getByRole("dialog").waitFor({ state: "detached" });
  await restart();
  assert.equal((await get(ep("planner"))).progress[0].value, 5);
  await p.setViewportSize({ width: 320, height: 680 });
  await visit();
  await search("agent");
  await p.keyboard.press("ArrowDown");
  await expect(results.getByRole("option", { selected: true })).toHaveId("st-result-1");
  await shot("small");
  assert.deepEqual(await check(p), []);
  await esc();
  await search("backup");
  await p.keyboard.press("Enter");
  await expect(p.locator("#setting-backups")).toBeFocused();
  await expect(p.locator("#setting-backups")).toBeInViewport();
  const jump = p.getByRole("combobox", { name: "Jump to setting" });
  for (const key of [
    "notifications",
    "about",
    "display",
    "workspace",
    "privacy",
    "presentation",
    "storage",
    "workday",
    "defaults",
    "resources",
    "reset",
    "navigation",
  ]) {
    await jump.selectOption(key);
    const target = p.locator("#setting-" + key);
    await expect(target).toBeFocused();
    await expect(target).toBeInViewport();
  }
  console.log(
    "Palette shortcuts, screen reader semantics, body search, accents, navigation, concurrent measurements and restart passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
