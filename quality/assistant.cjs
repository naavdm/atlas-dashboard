const { run, assert, expect } = require("./harness.cjs");
run(async ({ p, post, get, ep, visit, button, label, shot, ready, restart }) => {
  const project = {
    name: "Studio",
    repository: "",
    cover: null,
    color: "iris",
    release: "Beta",
    target: null,
    milestones: [
      { title: "Build", done: true },
      { title: "Check navigation", done: false },
    ],
    links: [],
  };
  const data = await post(ep("projects"), {
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    previous: null,
    action: "saveProject",
    project,
  });
  const projectId = data.projects[0].id;
  assert.ok(projectId);
  const api = ep("assistant");
  await post(api + "-other", {}, 409);
  await p.addInitScript({ path: require.resolve("axe-core") });
  await visit("/#projects/Studio");
  const accessibility = async () => {
    const problems = await require("./audit.cjs").check(p);
    assert.deepEqual(
      problems.filter((v) => ["serious", "critical"].includes(v.impact)),
      [],
    );
  };
  const dialog = p.getByRole("dialog", { name: "Atlas assistant" });
  await expect(dialog).toBeHidden();
  await button("Atlas assistant").click();
  await expect(label("Current project")).toHaveValue(projectId);
  await expect(dialog).toContainText("Check navigation");
  await button("Update tracker & tasks").click();
  await label("What changed?").fill("Reviewed layout");
  await label("Next step").fill("Test the revised menus");
  await label("Create a project task for this step").check();
  await button("Save check-in").click();
  await expect(dialog).toContainText("Reviewed layout");
  const afterCheckIn = await get(api);
  assert.equal(afterCheckIn.brief.projects[0].tasks[0].title, "Test the revised menus");
  assert.equal(afterCheckIn.brief.projects[0].last.update, "Reviewed layout");
  await label("Message").fill("What’s next?");
  await button("Send message").click();
  await expect(dialog.getByRole("log")).toContainText("Suggested next step");
  await label("Message action").selectOption("decision");
  await label("Message").fill("Keep navigation simple");
  await button("Send message").click();
  await expect(dialog.getByRole("log")).toContainText("Keep navigation simple");
  await label("Message").fill("What did we decide?");
  await button("Send message").click();
  await expect(dialog.getByRole("log")).toContainText("decision — Keep navigation simple");
  await label("Message").fill("Unsent follow-up");
  await p.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(button("Atlas assistant")).toBeFocused();
  await button("Atlas assistant").click();
  await expect(label("Message")).toHaveValue("Unsent follow-up");
  await label("Message").fill("");
  await shot("panel");
  await accessibility();
  await button("History and decisions").click();
  await p.getByText("Import a private Atlas call", { exact: true }).click();
  const previous = {
    source: "private-atlas-call-history",
    historicalDialogueOnly: true,
    call: { id: crypto.randomUUID(), startedAt: "2026-01-02T18:00:00Z", coverage: "partial" },
    lines: [
      { role: "user", delta: "Use a short introduction", startMs: 100 },
      { role: "assistant", delta: "Keep this entry out", startMs: 200 },
    ],
  };
  await label("Previous call JSON").setInputFiles({
    name: "history.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(previous)),
  });
  await p.getByLabel(/Use a short introduction/).check();
  await button("Save selected notes (1)").click();
  await expect(dialog.getByRole("log")).toContainText("Use a short introduction");
  assert.doesNotMatch(JSON.stringify(await get(api)), /Keep this entry out/);
  await button("Voice and privacy").click();
  await expect(dialog.locator(".aa-checkup")).toContainText("Local mode is ready. No provider file was found.");
  await expect(dialog.getByRole("region", { name: "Connect your first model" })).toContainText(
    "./atlas --assistant-setup",
  );
  await expect(dialog.locator(".aa-options fieldset")).toContainText("Share once sends the previews");
  await expect(dialog.locator(".aa-options fieldset")).toContainText("whole first picture");
  await dialog.locator(".aa-checkup").scrollIntoViewIfNeeded();
  await shot("setup");
  await accessibility();
  const original = p.viewportSize();
  await p.setViewportSize({ width: 360, height: 780 });
  await dialog.locator(".aa-checkup").scrollIntoViewIfNeeded();
  await expect.poll(() => dialog.locator(".aa-checkup").evaluate(d => d.scrollWidth - d.clientWidth)).toBeLessThan(2);
  await shot("setup-phone");
  await p.setViewportSize(original);
  await button("Open setup guide").click();
  await expect(
    p.getByRole("dialog").getByRole("heading", { name: "Atlas assistant", exact: true }),
  ).toBeVisible();
  await p.keyboard.press("Escape");
  await button("Atlas assistant").click();
  await button("Conversation").click();
  await button("Visual library").click();
  await button("Draw latest roadmap").click();
  await expect(p.locator(".aa-chart")).toContainText("Check navigation");
  await shot("roadmap");
  await button("Visual library").click();
  const file = async (name, color) => {
    const data = await p.evaluate((color) => {
      const c = document.createElement("canvas");
      c.width = 390;
      c.height = 844;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fcf9f2";
      ctx.fillRect(0, 0, 390, 844);
      ctx.fillStyle = color;
      ctx.font = "bold 27px system-ui";
      ctx.fillText("Today's plan", 30, 90);
      ctx.fillRect(25, 570, 340, 65);
      ctx.fillStyle = "white";
      ctx.fillText("Continue", 130, 612);
      return c.toDataURL();
    }, color);
    await label("Image file").setInputFiles({
      name,
      mimeType: "image/png",
      buffer: Buffer.from(data.split(",")[1], "base64"),
    });
    await expect(p.locator(".aa-photo img")).toHaveAttribute("alt", name);
  };
  await file("Today.png", "#087375");
  await button("Visual library").click();
  await file("Plan.png", "#134780");
  const clip = p.locator(".aa-photo img").first();
  // The image mounts before onLoad and ResizeObserver establish its final aspect ratio.
  await expect.poll(() => clip.evaluate((img) => {
    const rect = img.getBoundingClientRect();
    return img.naturalHeight > 0 && rect.height > 100 &&
      Math.abs(rect.width / rect.height - img.naturalWidth / img.naturalHeight) < 0.002;
  })).toBe(true);
  const box = await clip.boundingBox();
  await clip.click({ position: { x: box.width * 0.5, y: box.height * 0.71 } });
  await label("Pin label").fill("Primary action");
  await button("Pin").click();
  await button("Zoom in").click();
  await button("Zoom in").click();
  await label("Compare with").selectOption({ label: "Today.png" });
  await button("Save view").click();
  await expect(button("Saved")).toBeVisible();
  const snapshot = await get(api);
  assert.equal(snapshot.lines.at(-1).frame.marks[0].label, "Primary action");
  const pin = snapshot.lines.at(-1).frame.marks[0];
  assert(Math.abs(pin.x - 50) < 1 && Math.abs(pin.y - 71) < 1, "pin matches the selected region");
  assert.equal(snapshot.lines.at(-1).frame.zoom, 2);
  assert.equal(snapshot.lines.at(-1).frame.compare, snapshot.visuals[1].id);
  await expect(p.locator(".aa-photo img")).toHaveCount(2);
  for (const [width, height] of [
    [1440, 940],
    [390, 844],
    [844, 390],
    [320, 640],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(180);
    await shot("compare-" + width);
    if (width === 390) await accessibility();
    assert(
      await dialog.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          el.querySelector(".aa-shell").scrollWidth <= el.clientWidth + 1,
      ),
      "overflow " + width,
    );
    assert(await p.locator(".aa-gallery").evaluate((el) => el.clientHeight > 85), "gallery " + width);
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await button("Back to conversation").click();
  await label("Message").fill("Zoom to Primary action");
  await button("Send message").click();
  await expect(dialog).toContainText("Primary action");
  await button("Back to conversation").click();
  await button("Hands-free mode").click();
  await expect(p.locator(".aa-photo")).toHaveCount(0);
  await expect(dialog).not.toContainText("Primary action");
  await shot("drive");
  await button("I’m parked").click();
  await button("Close assistant").click();
  await restart();
  await p.reload();
  await ready();
  await button("Atlas assistant").click();
  await expect(dialog).toContainText("Keep navigation simple");
  await dialog.getByRole("button", { name: "Plan.png" }).nth(1).click();
  await expect(dialog).toContainText("200%");
  await expect(dialog).toContainText("Primary action");
  await expect(p.locator(".aa-photo img")).toHaveCount(2);
  await button("Close assistant").click();
  await expect(dialog).toBeHidden();
  console.log("Assistant browser journey passed.");
});
