const { run, expect, assert, save, scratch } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = require("node:fs");
const home = mkdtempSync(scratch + "/first-work-");
mkdirSync(home + "/.atlas-agents", { recursive: true });
const file = home + "/.atlas-agents/delivery.json";
const title = "Review design notes";
const privateDetail = "Notes stay inside this synthetic agent";
function update(title) {
  const snapshot = JSON.stringify({
    version: 1,
    at: new Date().toISOString(),
    agent: "Release helper",
    status: "Available",
    tasks: [
      { id: "review", title, project: "Client portal", priority: "high", detail: privateDetail },
      { id: "confirm", title: "Confirm launch time", project: "Launch" },
    ],
  });
  writeFileSync(file, snapshot);
  return snapshot;
}
update(title);
run(
  async ({ p, visit, button, label, get, shot, restart, ready }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const audit = {};
    await visit();
    await p.getByRole("button", { name: /Set up Atlas with AI/ }).click();
    const proposal = p.locator("#az-proposal");
    await expect(proposal).toBeVisible({ timeout: 20000 });
    await ready();
    const id = (await get("/api/companies"))[0].id;
    const resource = (s) => "/api/workspace/atlas/owner/" + s + "/" + id;
    const plan = {
      version: 1,
      aims: ["build", "plan"],
      tracking: "both",
      tools: ["agentFeed"],
      create: {
        project: { name: "Field notes" },
        tasks: [{ title: "Draft announcement", today: true }],
      },
    };
    const wizard = p.locator(".az-wizard");
    const tools = p.getByRole("dialog", { name: "Tasks from tools" });
    const reviewed = wizard.getByRole("region", { name: "Connected tasks in draft" });
    const readStorage = () => p.evaluate(() => JSON.stringify(localStorage));
    await proposal.fill(JSON.stringify(plan));
    await button("Review plan").click();
    await button("From tools").click();
    await label("Tool to connect").selectOption("agentFeed");
    await tools.getByRole("button", { name: "Connect", exact: true }).click();
    await label("Feed name").fill("delivery");
    await button("Connect and check").click();
    await button("Done").click();
    await tools.getByRole("checkbox", { name: /Review design notes/ }).check();
    await button("Use 1 task").click();
    await expect(reviewed).toContainText(title);
    await expect(wizard).toContainText("2 tasks");
    await expect(wizard).toContainText("Apply changes to copy into Field notes");
    await p.setViewportSize({ width: 390, height: 844 });
    await reviewed.scrollIntoViewIfNeeded();
    await p.evaluate(() => document.fonts.ready);
    await shot("review-work");
    // The scrolling step has a 7px gutter in the dialog padding for focus rings.
    for (const width of [320, 390, 768, 1280, 1920]) {
      await p.setViewportSize({ width, height: 844 });
      await reviewed.scrollIntoViewIfNeeded();
      for (const area of [
        p.locator("dialog[open]").last(),
        wizard.locator(".az-stage"),
        reviewed,
        reviewed.locator(".dp-scroll"),
      ]) {
        const { id, overflow } = await area.evaluate((node) => ({
          id: node.className,
          overflow: node.scrollWidth - node.clientWidth,
        }));
        assert(overflow <= 1, `${width} px: ${id} scrolls horizontally by ${overflow} px`);
      }
    }
    await p.setViewportSize({ width: 390, height: 844 });
    audit.review = await check(p);
    assert(!(await readStorage()).includes(title));
    await button("Back").click();
    assert.deepEqual(JSON.parse(await proposal.inputValue()), plan);
    await button("Review plan").click();
    await expect(reviewed).toContainText(title);
    await button("Live preview").click();
    await expect(p.locator(".az-grid")).toContainText(title);
    await button("Back to review").click();
    assert.equal((await get(resource("todos"))).items.length, 0);
    assert(!(await readStorage()).includes(title));
    const tracking = p.getByRole("combobox", { name: "Tracking for this plan", exact: true });
    await tracking.selectOption("manual");
    await expect(reviewed).toHaveCount(0);
    await expect(wizard).toContainText("By hand leaves 1 connected task out");
    await expect(button("From tools")).toHaveCount(0);
    await button("Live preview").click();
    await expect(p.locator(".az-grid")).toContainText("Draft announcement");
    await expect(p.locator(".az-grid")).not.toContainText(title);
    await button("Back to review").click();
    await tracking.selectOption("include");
    await expect(reviewed).toContainText(title);
    await button("Finish later").click();
    await expect(p.getByRole("dialog", { name: "Finish later?" })).toContainText("connected task references");
    await button("Save draft and close").click();
    await expect(p.getByRole("dialog")).toHaveCount(0);
    assert((await readStorage()).includes(title));
    assert(!(await readStorage()).includes(privateDetail));
    const revised = "Review approved design";
    const snapshot = update(revised);
    await restart();
    await visit("/#settings");
    await button("Resume setup").click();
    await expect(reviewed).toContainText(title);
    await button("From tools").click();
    await tools.getByRole("button", { name: /^Refresh / }).click();
    await expect(tools).toContainText("Review changed tasks");
    await expect(tools).toContainText(revised);
    await button("Remove outdated picks").click();
    await tools.getByRole("checkbox", { name: /Review approved design/ }).check();
    await button("Use 1 task").click();
    await expect(reviewed).toContainText(revised);
    await button("Back").click();
    assert(!(await proposal.inputValue()).includes("design"));
    assert(!(await proposal.inputValue()).includes("fromTools"));
    await button("Review plan").click();
    await p.setViewportSize({ width: 1440, height: 960 });
    await reviewed.scrollIntoViewIfNeeded();
    await shot("resume-work");
    audit.resume = await check(p);
    await button("Apply changes").click();
    await expect(button("Open Home")).toBeVisible({ timeout: 30000 });
    await button("Open Home").click();
    await ready();
    const state = await get(resource("todos"));
    assert.equal(state.items.length, 2);
    assert.equal(state.projects.length, 1);
    assert(state.items.every((t) => t.project === "Field notes" && t.meta.planned));
    const work = state.items.find((t) => t.external);
    assert.equal(work.title, revised);
    assert.equal(work.meta.priority, "high");
    assert.equal(work.meta.description, "");
    assert.equal(readFileSync(file, "utf8"), snapshot);
    assert(!(await readStorage()).includes(title));
    assert(!(await readStorage()).includes(revised));
    await restart();
    assert.deepEqual(await get(resource("todos")), state);
    save("audit.json", audit);
    assert.deepEqual(
      Object.values(audit)
        .flat()
        .filter((x) => ["serious", "critical"].includes(x.impact)),
      [],
    );
    console.log(
      "New workspace, manual agent consent after assistant review, source isolation, resume and stale work, preview, atomic setup and restart passed.",
    );
  },
  { empty: true, env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
