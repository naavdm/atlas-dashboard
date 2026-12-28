const { run, assert, expect } = require("./harness.cjs");
run(async ({ p, post, get, ep, visit, button, shot, restart }) => {
  const result = await post(ep("projects"), {
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    previous: null,
    action: "saveProject",
    project: {
      name: "Studio",
      repository: "",
      cover: null,
      color: "iris",
      release: "Beta",
      target: null,
      milestones: [],
      links: [],
    },
  });
  const project = result.projects[0].id;
  const api = ep("assistant");
  await post(api, {
    id: crypto.randomUUID(),
    revision: (await get(api)).revision,
    command: { type: "remember", kind: "decision", text: "Keep the editor offline", project },
  });
  const notebookId = crypto.randomUUID();
  const save = async (body) =>
    post(ep("planner"), {
      requestId: crypto.randomUUID(),
      expectedRevision: (await get(ep("planner"))).revision,
      change: {
        action: "notes",
        projectId: project,
        data: {
          id: notebookId,
          title: "Release design",
          color: "iris",
          project: "Studio",
          decision: true,
          pinned: false,
          body,
        },
      },
    });
  await save("Original draft");
  const commands = [];
  p.on("request", (r) => {
    if (r.url().endsWith(api) && r.method() === "POST") commands.push(r.postDataJSON());
  });
  await p.addInitScript({ path: require.resolve("axe-core") });
  const open = async () => {
    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    await button("History and decisions").click();
    await p.locator(".aa-notebook summary").first().click();
  };
  const panel = p.locator(".aa-notebook");
  const choose = async () => {
    await button("Review notebook decisions").click();
    await panel.getByRole("button", { name: /^Release design/ }).click();
  };
  await open();
  await choose();
  await expect(panel).toContainText("Original draft");
  await save("Require two successful offline tests");
  await button("Copy to Atlas history").click();
  await expect(panel.getByRole("alert")).toBeVisible();
  assert(!(await get(api)).lines.some((l) => l.id === notebookId));
  await choose();
  await expect(panel).toContainText("Require two successful offline tests");
  await expect(p.locator(".aa").getByRole("alert")).toHaveCount(0);
  await button("Cancel copy").click();
  assert.equal(commands.length, 1);
  await choose();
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
    await shot("copy-" + label);
    const failures = (await require("./audit.cjs").check(p)).filter((q) =>
      ["serious", "critical"].includes(q.impact),
    );
    assert.deepEqual(failures, []);
  }
  await button("Copy to Atlas history").click();
  await expect(panel.getByRole("status")).toContainText("Decision copied to Atlas history");
  await button("Review Atlas decisions").click();
  await panel.getByRole("button", { name: /^Keep the editor/ }).click();
  await button("Copy to project notebook").click();
  await expect(panel.getByRole("status")).toContainText("Decision copied to project notebook");
  assert.equal(commands.length, 3);
  assert(!JSON.stringify(commands).includes("Require two successful"));
  await p.goto("about:blank");
  await restart();
  const plan = await get(ep("planner"));
  assert.equal(plan.notes.length, 2);
  assert(plan.notes.every((n) => n.data.decision && n.data.project === "Studio"));
  assert(plan.notes.some((n) => n.data.body.includes("Keep the editor offline")));
  const history = (await get(api)).lines;
  assert.equal(history.filter((l) => l.kind === "decision").length, 2);
  assert.equal(history.filter((l) => l.text.includes("Require two successful")).length, 1);
  await p.setViewportSize({ width: 1440, height: 940 });
  await open();
  for (const label of ["Review Atlas decisions", "Review notebook decisions"]) {
    await button(label).click();
    await expect(panel).toContainText("2 already linked");
    await expect(panel).toContainText("0 available");
  }
  console.log(
    "Both copy directions, stale approval, cancellation, four viewports, local restart and duplicate suppression passed.",
  );
});
