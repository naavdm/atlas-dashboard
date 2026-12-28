const { run, expect, assert, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const boot = async (p) => p.addInitScript({ path: require.resolve("axe-core") });
const action = (p, name) => p.getByRole("button", { name });
const wizard = (p) => p.locator("dialog:has(> .az-wizard)");
const issues = {};
async function capture(p, shot, label, element = wizard(p)) {
  await p.evaluate(() => document.fonts.ready);
  await shot(label);
  if (await element.count()) {
    assert(await element.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), label + " overflow");
  }
  const findings = await check(p);
  issues[label] = findings;
  save("a11y.json", issues);
}
const ai = {
  version: 1,
  aims: ["build", "plan", "usage", "habits"],
  tools: ["codex", "todoist"],
  create: {
    project: { name: "Test release" },
    tasks: [
      { title: "Check desktop builds", today: true, priority: "high" },
      { title: "Prepare notes", today: true },
    ],
    routine: { title: "Review the build", days: "weekdays" },
    goal: { title: "Ship both tasks", source: "tasks", target: 2 },
    automation: { title: "Daily checks", schedule: "Weekdays" },
  },
};
(async () => {
  await run(
    async ({ p, visit, button, label, ready, shot, restart, get }) => {
      await boot(p);
      await visit();
      await capture(p, shot, "welcome", p.locator(".as-landing"));
      await action(p, /Guide me through setup/).click();
      await expect(wizard(p)).toBeVisible();
      await ready();
      await capture(p, shot, "aims");
      await action(p, /Build projects/).click();
      await action(p, /Plan my day Tasks/).click();
      await action(p, /Follow my health/).click();
      await button("Continue").click();
      await capture(p, shot, "preferences");
      await button("Back").click();
      await expect(action(p, /Build projects/)).toHaveAttribute("aria-pressed", "true");
      await button("Continue").click();
      await button("Continue").click();
      await button("Codex").click();
      await button("GitHub").click();
      await capture(p, shot, "connections");
      await button("Quota setup").click();
      await expect(p.getByRole("dialog", { name: "AI quota setup" })).toBeVisible();
      await p.keyboard.press("Escape");
      await wizard(p)
        .locator(".az-source")
        .filter({ hasText: "GitHub" })
        .getByRole("button", { name: "Connect" })
        .click();
      await expect(p.locator("dialog[open]")).toHaveCount(2);
      await p.keyboard.press("Escape");
      await p.reload();
      await ready();
      await expect(button("GitHub")).toHaveAttribute("aria-pressed", "true");
      await button("Continue").click();
      await button("Garmin Connect").click();
      await capture(p, shot, "wearables");
      await button("Set up Garmin Connect").click();
      await expect(p.locator("dialog[open]")).toHaveCount(2);
      await p.keyboard.press("Escape");
      await button("Review Home").click();
      await expect(wizard(p)).toContainText("Projects");
      await capture(p, shot, "review");
      await button("Live preview").click();
      await expect(p.locator(".az-grid .home-grid")).toHaveAttribute("inert", "");
      assert.equal(
        await p.locator(".az-grid .home-grid").evaluate((el) => getComputedStyle(el).display),
        "grid",
      );
      await shot("preview");
      await button("Back to review").click();
      await button("Apply changes").click();
      await expect(wizard(p)).toContainText("ready to go");
      await capture(p, shot, "finish");
      await action(wizard(p), /Plan my day/).click();
      await label("Project name").fill("Test milestones");
      await label("Task 1").fill("Plan build");
      await button("Save plan").click();
      await expect(p.locator(".tasks-panel")).toContainText("Plan build");
      await p.getByRole("checkbox", { name: "Plan build",exact:true }).click();
      await expect(p.locator("[data-widget=projects]")).toContainText("100%");
      const id = (await get("/api/companies"))[0].id;
      await restart();
      await p.reload();
      await ready();
      await expect(wizard(p)).toHaveCount(0);
      await expect(p.locator("[data-widget=projects]")).toContainText("Test milestones");
      assert((await get("/api/workspace/atlas/owner/todos/" + id)).items[0].completedAt);
      await visit("/#settings");
      await button("Guided setup").click();
      await button("Undo last layout").click();
      await expect(wizard(p)).toContainText("previous layout");
      await button("Open Home").click();
      await expect(p.locator("[data-widget=projects]")).toHaveCount(0);
      assert((await get("/api/workspace/atlas/owner/todos/" + id)).items[0].completedAt);
    },
    { empty: true },
  );
  console.log(
    "Guided setup, calendar, wearable handoff, preview, project, day plan, restart and layout undo passed",
  );
  await run(
    async ({ p, visit, button, ready, shot, get, restart }) => {
      await boot(p);
      await visit();
      await action(p, /Set up Atlas with AI/).click();
      await expect(wizard(p)).toBeVisible();
      await ready();
      await button("Hermes").click();
      await button("Read prompt").click();
      await expect(p.getByLabel("Setup prompt")).toHaveValue(/Help me set up/);
      await button("Hide prompt").click();
      await capture(p, shot, "assistant");
      const input = p.locator("#az-proposal");
      await input.fill(JSON.stringify({ ...ai, command: "run" }));
      await button("Review plan").click();
      await expect(wizard(p)).toContainText("Remove fields");
      await input.fill(JSON.stringify(ai));
      await button("Review plan").click();
      await expect(wizard(p)).toContainText("Test release");
      await capture(p, shot, "proposed");
      await p.getByRole("checkbox", { name: /Prepare notes/ }).uncheck();
      await button("Apply changes").click();
      await expect(wizard(p)).toContainText("enough tasks");
      await p.getByRole("checkbox", { name: /Prepare notes/ }).check();
      await p.getByRole("checkbox", { name: /Daily checks/ }).uncheck();
      const id = (await get("/api/companies"))[0].id;
      const path = (kind) => "/api/workspace/atlas/owner/" + kind + "/" + id;
      assert.equal((await get(path("todos"))).items.length, 0);
      assert.equal((await get(path("connections"))).sources.length, 0);
      await button("Apply changes").click();
      await expect(wizard(p)).toContainText("Recovery point saved");
      await button("Open Home").click();
      assert.equal((await get(path("planner"))).jobs.length, 0);
      assert.equal((await get(path("todos"))).items.length, 2);
      assert.equal((await get(path("connections"))).sources.length, 0);
      assert(!(await p.evaluate(() => JSON.stringify(localStorage))).includes("Test release"));
      await expect(p.locator(".tasks-panel")).toContainText("Check desktop builds");
      await p.getByRole("checkbox", { name: "Check desktop builds",exact:true }).click();
      await expect(p.locator("[data-widget=projects]")).toContainText("50%");
      await expect(p.locator("[data-widget=goalGauge]")).toContainText("50%");
      await restart();
      await p.reload();
      await ready();
      await expect(p.locator("[data-widget=goalGauge]")).toContainText("50%");
      await shot("ai-home");
      await visit("/#integrations");
      await button("Configure with AI").click();
      await expect(input).toHaveValue("");
    },
    { empty: true },
  );
  console.log(
    "AI plan validation, record approval, recovery point, no automatic connections, progress and settings passed",
  );
  await run(
    async ({ p, visit, button, ready, shot }) => {
      await boot(p);
      await visit();
      for (const [width, height] of [
        [320, 568],
        [390, 844],
        [768, 1024],
        [1366, 768],
        [2560, 1440],
      ]) {
        await p.setViewportSize({ width, height });
        await capture(p, shot, "start-" + width, p.locator(".as-landing"));
      }
      await p.setViewportSize({ width: 390, height: 844 });
      await button("Skip setup").click();
      await p.waitForURL("**/LOCAL/workspace/home");
      await ready();
      await expect(wizard(p)).toHaveCount(0);
      await visit("/#settings");
      await button("Guided setup").click();
      await action(p, /Track AI usage/).click();
      await capture(p, shot, "aims-mobile");
      await button("Continue").click();
      await action(p, /By hand/).click();
      await button("Finish later").click();
      await button("Resume setup").click();
      await expect(action(p, /By hand/)).toHaveAttribute("aria-pressed", "true");
      await button("Review Home").click();
      await expect(wizard(p)).toContainText("Layout change");
      await capture(p, shot, "review-mobile");
      await button("Back").click();
      await button("Back").click();
      await button("Use AI").click();
      await capture(p, shot, "assistant-mobile");
      await p.setViewportSize({ width: 320, height: 560 });
      await capture(p, shot, "assistant-narrow");
      await button("Exit setup").click();
      await expect(button("Resume setup")).toHaveCount(0);
    },
    { empty: true, touch: true },
  );
  const failed = Object.fromEntries(
    Object.entries(issues).filter(([_, a]) => a.some((x) => ["serious", "critical"].includes(x.impact))),
  );
  assert.deepEqual(failed, {});
  console.log("Skip, manual, resume, back, mobile and accessibility passed");
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
