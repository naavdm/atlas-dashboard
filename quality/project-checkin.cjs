// Disposable workspace. Proposals and work history here are synthetic.
const { run, save, expect, assert } = require("./harness.cjs");
const { desktopSizes } = require("./review-screens.cjs");
const { randomUUID: id } = require("node:crypto");
const { check } = require("./audit.cjs");
run(async ({ p, visit, button, label, shot, companyId, get, ep, post, restart }) => {
  await p.context().addInitScript({ path: require.resolve("axe-core") });
  const now = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });
  const day = (n) => new Date(Date.parse(now) + n * 86400000).toISOString().slice(0, 10);
  let state = await get(ep("todos"));
  async function send(action, body, kind = "projects") {
    state = await post(ep(kind), { expectedRevision: state.revision, requestId: id(), action, ...body });
  }
  const project = {
    name: "Orbit",
    release: "Desktop beta",
    target: day(6),
    color: "mint",
    cover: null,
    repository: "",
    links: [],
    milestones: [
      { title: "Offline installer", done: false },
      { title: "Windows release", done: false },
    ],
    tracking: { method: "hybrid", hybrid: ["tasks", "agent"] },
  };
  await send("saveProject", { previous: null, project });
  for (const title of ["Verify Linux installer", "Add offline recovery", "Sign Windows build"])
    await send("create", { id: id(), title, dueDate: day(2), project: project.name }, "todos");
  await send("checkIn", {
    projectName: project.name,
    projectId: state.projects[0].id,
    expectedProgress: 0,
    entry: { update: "Ready for testing.", next: "Verify Linux installer", createTask: false },
  });
  const baseline = state.checkIns[0].id;
  for (const t of state.items.slice(1)) await send("complete", { id: t.id, done: true }, "todos");
  project.milestones[0].done = true;
  project.tracking.blockers = "Waiting for the Windows signing certificate";
  await send("saveProject", { previous: "Orbit", project });
  const observedAt = new Date(Date.now() - 60000).toISOString();
  await send("propose", {
    report: {
      project: "Orbit",
      agent: "Build assistant",
      percent: 90,
      summary: "Offline recovery passed on Linux. Windows signing is still pending.",
      observedAt,
      evidence: ["Installer smoke test passed", "Recovery test passed"],
    },
  });
  await p.setViewportSize({ width: 1850, height: 896 });
  await visit("/#projects");
  await button("Review").click();
  const dialog = p.getByRole("dialog", { name: "Project check-in · Orbit" });
  const inside = (name) => dialog.getByRole("button", { name, exact: true });
  await p.evaluate(() => document.fonts.ready);
  const elapsed = await button("Check in").evaluate(async (el) => {
    const start = performance.now();
    el.click();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return performance.now() - start;
  });
  await expect(dialog).toContainText("Add offline recovery");
  await expect(dialog).toContainText("Offline installer");
  await expect(dialog).toContainText("If approved · 78%");
  await expect(dialog).toContainText("Waiting for the Windows signing certificate");
  await expect(dialog.getByRole("combobox", { name: "Report decision" })).toHaveValue("later");
  const sizes = {};
  for (const [width, height] of desktopSizes) {
    await p.setViewportSize({ width, height });
    await p.evaluate(() => document.fonts.ready);
    sizes[width] = await dialog.evaluate((el) => ({
      width: el.clientWidth,
      height: el.clientHeight,
      content: el.scrollHeight,
      overflow: [el, ...el.querySelectorAll(".pci-columns,.pci-stack,.pci-report,.pci-stats,footer,button")]
        .filter((n) => n.scrollWidth > n.clientWidth + 2)
        .map((n) => n.className),
    }));
    save("sizes.json", { sizes, elapsed });
    if (width !== 1920) await shot(width === 2515 ? "monitor" : width === 1850 ? "tv" : "laptop");
  }
  const audit = await check(p);
  save("audit.json", audit);
  assert.deepEqual(audit, []);
  for (const info of Object.values(sizes)) {
    assert.deepEqual(info.overflow, []);
    assert(info.width > 850);
    assert(info.content <= info.height + 2);
  }
  await dialog.getByText("View evidence · 2", { exact: true }).click();
  await expect(dialog.getByText("Installer smoke test passed", { exact: true })).toBeVisible();
  await p.keyboard.press("Escape");
  assert.equal((await get(ep("todos"))).revision, state.revision);
  await button("Open project").click();
  await expect(p.locator(".pci-impact")).toContainText("67% → 78%");
  await label("Approved %").fill("70");
  await expect(p.locator(".pci-impact")).toContainText("67% → 68%");
  await button("Check in").click();
  await dialog.getByRole("combobox", { name: "Report decision" }).selectOption("approve");
  await dialog.getByLabel("Approved %").fill("80");
  await expect(dialog.locator(".pci-outcome")).toContainText("73%");
  await dialog.getByText("Add an update or next step", { exact: true }).click();
  await p
    .getByRole("textbox", { name: "What changed?", exact: true })
    .fill("Linux verified. Windows follows after signing.");
  await label("Next step").fill("Run the Windows smoke test");
  await label("Create a project task for this step").check();
  await expect(dialog.locator(".pci-outcome")).toContainText("65%");
  await shot("approval");
  const path = "**" + ep("projects");
  await p.route(path, (route) => route.fulfill({ status: 503, json: { error: "Offline" } }));
  await inside("Approve & save").click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  assert.equal((await get(ep("todos"))).revision, state.revision);
  await p.unroute(path);
  await inside("Approve & save").click();
  await expect(dialog).toHaveCount(0);
  state = await get(ep("todos"));
  assert.equal(state.checkIns[0].value, 65);
  assert.equal(state.reports[0].approved, 80);
  assert.equal(state.checkIns[1].id, baseline);
  assert.equal(state.items[0].title, "Run the Windows smoke test");
  await restart();
  await p.goto("about:blank");
  await visit("/#projects/Orbit");
  await button("Check in").click();
  await expect(dialog).toContainText("Run the Windows smoke test");
  await expect(dialog).toContainText("No task or milestone changes recorded");
  await dialog.getByText("Check-in history · 2", { exact: true }).click();
  await expect(dialog.getByText("Ready for testing.", { exact: true })).toBeVisible();
  await p.keyboard.press("Escape");
  await send("saveProject", {
    previous: null,
    project: { ...project, name: "Relay", tracking: { method: "manual", manual: 30 } },
  });
  await p.goto("about:blank");
  await visit("/#projects/Relay");
  await expect(p.getByRole("heading", { level: 1 })).toHaveText("Relay");
  await button("Check in").click();
  await label("Manual progress %").fill("55");
  await p.getByRole("textbox", { name: "What changed?", exact: true }).fill("Prototype accepted");
  await label("Next step").fill("Write launch notes");
  await shot("manual");
  await send("create", { id: id(), title: "Follow up", dueDate: null, project: "Relay" }, "todos");
  await button("Save check-in").click();
  await button("Refresh review").click();
  await expect(p.getByRole("textbox", { name: "What changed?", exact: true })).toHaveValue(
    "Prototype accepted",
  );
  await expect(label("Manual progress %")).toHaveValue("30");
  await label("Manual progress %").fill("55");
  await button("Save check-in").click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  const after = await get(ep("todos"));
  assert.equal(after.projects[0].tracking.manual, 55);
  assert.equal(after.items.length, state.items.length);
  assert.equal(after.checkIns[0].next, "Write launch notes");
  await p.evaluate(
    (id) => localStorage.setItem("atlas.studio.v1:" + id, JSON.stringify({ theme: "ion" })),
    companyId,
  );
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.reload();
  await button("Check in").click();
  await shot("ion");
  assert.deepEqual(await check(p), []);
  await p.setViewportSize({ width: 320, height: 780 });
  assert(await p.getByRole("dialog").evaluate((n) => n.scrollWidth <= n.clientWidth + 1));
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.getByText("Check-in history · 1", { exact: true }).click();
  await button("Clear check-in history").click();
  await button("Cancel").click();
  await expect(button("Save check-in")).toBeEnabled();
  await expect(p.getByRole("dialog")).toContainText("Progress stays at");
  assert.equal((await get(ep("todos"))).revision, after.revision);
  if (p.context().browser().browserType().name() === "firefox") {
    await p.emulateMedia({ reducedMotion: "no-preference" });
    const target = button("Save check-in");
    await target.hover();
    await p.mouse.down();
    const press = await target.evaluate(async (n) => {
      getComputedStyle(n).transform;
      for (const effect of n.getAnimations()) effect.updatePlaybackRate(0.1);
      await new Promise((resolve) => setTimeout(resolve, 220));
      return { transform: getComputedStyle(n).transform, timing: getComputedStyle(n).transitionDuration };
    });
    await p.mouse.move(4, 4);
    await p.mouse.up();
    save("pressed.json", press);
    assert.notEqual(press.transform, "none");
  }
  await button("Clear check-in history").click();
  await button("Confirm clear").click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  assert.equal((await get(ep("todos"))).checkIns.length, 2);
  console.log(
    "Review, manual check-in, hybrid proposal, preview, offline retry, stale refresh, restart, clear, desktop sizes and axe passed.",
  );
});
