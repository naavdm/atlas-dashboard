// Local API files and a mocked key response. No account or network access.
const { run, expect, assert, scratch, preload } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
const { mkdtempSync, mkdirSync, writeFileSync } = require("node:fs");
const { check } = require("./audit.cjs");
const home = mkdtempSync(scratch + "/api-attribution-");
mkdirSync(home + "/.atlas-usage");
const project = "Night shift automation ".repeat(2) + "UI";
const reader = "Team export ".repeat(5) + "Data";
assert.equal(project.length, 48);
assert.equal(reader.length, 64);
const at = new Date().toISOString();
const response = (model, total) => ({
  session: "test-session",
  project: project + " staging",
  response: {
    object: "response",
    id: model,
    model,
    created_at: Math.floor(Date.now() / 1000),
    usage: { total_tokens: total, input_tokens: total, output_tokens: 0 },
  },
});
writeFileSync(
  home + "/.atlas-usage/openai.json",
  JSON.stringify([response("Main fixture", 9997), response("Another fixture", 1)]),
);
writeFileSync(
  home + "/.atlas-usage/openrouter.json",
  JSON.stringify({
    id: "gen-test",
    created_at: at,
    model: "Tiny generation",
    native_tokens_prompt: 1,
    native_tokens_completion: 0,
    total_cost: 0.000001,
    is_byok: false,
  }),
);
writeFileSync(
  home + "/.atlas-usage/anthropic.json",
  JSON.stringify({
    at,
    project: "Other",
    response: {
      type: "message",
      model: "Sessionless",
      id: "another",
      usage: { input_tokens: 1, output_tokens: 0 },
    },
  }),
);

run(
  async ({ p, visit, button, label, post, get, ep, restart }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const jobs = [id(), id()];
    for (const [i, job] of jobs.entries())
      await post(ep("planner"), {
        expectedRevision: i,
        requestId: id(),
        change: {
          action: "jobs",
          data: {
            id: job,
            title: "Test automation " + i,
            color: "ocean",
            schedule: "Daily",
            agent: "Build",
            description: "",
            enabled: true,
            next: null,
            history: [],
          },
        },
      });
    await post(ep("projects"), {
      action: "saveProject",
      expectedRevision: 0,
      requestId: id(),
      previous: null,
      project: {
        name: project,
        color: "mint",
        cover: null,
        target: null,
        release: "",
        repository: "",
        links: [],
        milestones: [],
      },
    });
    const modal = p.getByRole("dialog");
    const dismissed = () => expect(modal).toHaveCount(0);
    const api = async () => (await get(ep("connections"))).sources;
    const planner = () => get(ep("planner"));
    const go = (page) => visit("/#" + page);
    const search = label("Find integration");
    const guide = async () => {
      await button("Open usage file guide").click();
      const handbook = p.getByRole("dialog", { name: "Atlas guide" });
      await expect(handbook.getByRole("heading", { name: "Record usage from an application" })).toBeVisible();
      await expect(handbook).toContainText("Choose what you have available");
      await p.keyboard.press("Escape");
      await expect(handbook).toHaveCount(0);
      await expect(modal).toHaveCount(1);
    };
    await go("integrations");
    await search.fill("OpenRouter quota");
    await button("Connect OpenRouter").click();
    await label("API token").fill("local_fixture_secret");
    await button("Connect and check").click();
    await dismissed();
    await go("usage");
    await expect(p.getByText("OpenRouter key totals", { exact: true })).toBeVisible();
    await expect(p.getByLabel("Quota and account reports")).toContainText("$12.34");
    await expect(p.locator(".st-ledger")).toHaveCount(0);
    await button("OpenRouter usage file").click();
    await expect(modal).toContainText("native_tokens_completion");
    await guide();
    await expect(modal).toContainText("native_tokens_prompt");
    await button("Connect and check").click();
    await button("Done").click();
    await dismissed();
    await go("integrations");
    for (const brand of ["OpenAI", "Anthropic"]) {
      await search.fill(brand + " API tokens");
      await button("Connect " + brand + " usage file").click();
      if (brand === "OpenAI") await expect(modal).toContainText("created_at");
      await label("Connection name").fill(reader);
      await button("Connect and check").click();
      await dismissed();
    }
    const sources = await api();
    assert(sources.every((s) => !s.error));
    const openai = sources.find((s) => s.config.source === "openai").config.id;
    const anthropic = sources.find((s) => s.config.source === "anthropic").config.id;
    const ledger = p.locator(".st-ledger");
    const main = ledger.filter({ hasText: "Main fixture" });
    const projectInput = modal.getByLabel("Project", { exact: true });
    const link = modal.getByRole("combobox", { name: "Automation", exact: true });
    const assign = async (job, target) => {
      await link.selectOption(job);
      await button("Assign session").click();
      await dismissed();
      const { assignments } = await planner();
      assert.equal(assignments.length, 1);
      const record = assignments[0].data;
      assert.equal(record.jobId, job);
      assert.equal(record.origin, openai);
      assert.equal(record.project, target);
    };
    await go("usage");
    await expect(ledger).toHaveCount(4);
    await expect(p.locator(".usage-share")).toHaveText([">99%", "<1%", "<1%"]);
    await button("Set budget").click();
    await label("Target in USD").fill("100");
    await button("Save target").click();
    await expect(p.locator(".usage-budget-sum")).toContainText(/<(?:US)?\$0\.00001/);
    await expect(p.locator(".usage-budget-sum")).toContainText("<0.01% used");
    await ledger.filter({ hasText: "Tiny generation" }).click();
    await expect(modal).toContainText("Include a project or agent");
    await p.keyboard.press("Escape");
    await dismissed();
    await ledger.filter({ hasText: "Sessionless" }).click();
    await expect(modal).toContainText("Project rules");
    await expect(button("Assign session")).toHaveCount(0);
    await p.keyboard.press("Escape");
    await dismissed();
    await main.click();
    await expect(modal).toContainText(project + " staging");
    await expect(projectInput).toHaveValue("");
    await assign(jobs[0], "");
    const detail = "projects/" + encodeURIComponent(project);
    const account = p.locator(".st-source-note").filter({ has: button("AI usage") });
    await go(detail);
    await expect(account).toContainText("Assign a session");
    await go("projects");
    await button("Project rules").click();
    await modal.locator("summary").filter({ hasText: "Review matches" }).click();
    await modal.getByRole("button", { name: /Main fixture|Another fixture/ }).click();
    await expect(modal).toContainText("up to 48 characters");
    await expect(button(project + " staging")).toHaveCount(0);
    await button("New rule").click();
    const choice = modal.getByRole("combobox", { name: "Usage source", exact: true });
    const captions = await choice.locator("option").allTextContents();
    assert.equal(new Set(captions).size, 2);
    assert(captions.every((caption) => caption.startsWith(reader + " · ")));
    const match = modal.getByRole("combobox", { name: "Exact value", exact: true });
    await choice.selectOption(anthropic);
    await expect(match).toHaveValue("Other");
    await choice.selectOption(openai);
    await expect(match).toHaveValue(project + " staging");
    await projectInput.fill(project);
    await expect(modal).toContainText("2 matching records");
    await button("Save rule").click();
    await expect(button("New rule")).toBeVisible();
    const { rules } = await planner();
    assert.equal(rules.length, 1);
    assert.equal(rules[0].data.label, reader);
    assert.equal(rules[0].data.origin, openai);
    await go("usage");
    await main.click();
    await expect(modal).toContainText("Assigned to " + project + " by a project rule");
    await expect(projectInput).toHaveValue("");
    await assign(jobs[1], "");
    await go(detail);
    await expect(account).toContainText("1 session · 2 records");
    await go("usage");
    await p.setViewportSize({ width: 390, height: 844 });
    await main.click();
    await projectInput.fill("Deliberate override");
    await assign(jobs[0], "Deliberate override");
    await ledger.filter({ hasText: "Another fixture" }).click();
    await expect(projectInput).toHaveValue("Deliberate override");
    await assign(jobs[1], "Deliberate override");
    await p.locator(".usage-tools > summary").click();
    await button("Import").click();
    await guide();
    await expect(modal).toContainText("manual entries");
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.deepEqual(
      (await check(p)).filter((e) => ["critical", "serious"].includes(e.impact)),
      [],
    );
    await p.goto("about:blank");
    await restart();
    // Make the last source arrive halfway through a press, after real records
    // have become usable. A newly inserted row must not steal the click.
    let release,
      waiting = false;
    const finalRead = new Promise((resolve) => (release = resolve));
    await p.route("**/connections/*", async (route) => {
      const request = route.request();
      const cmd = request.method() === "POST" ? request.postDataJSON() : undefined;
      if (cmd?.action === "refresh" && cmd.id === anthropic) {
        waiting = true;
        await finalRead;
      }
      await route.continue();
    });
    try {
      await go("usage");
      await expect.poll(() => waiting, { timeout: 15000 }).toBe(true);
      await expect(ledger).toHaveCount(3);
      await main.scrollIntoViewIfNeeded();
      const box = await main.boundingBox();
      await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await p.mouse.down();
      release();
      await expect(ledger).toHaveCount(4);
      await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const after = await main.boundingBox();
      await p.mouse.up();
      assert(
        Math.abs(box.y - after.y) < 3,
        "The selected row moved " + (after.y - box.y) + "px during a press",
      );
      await expect(projectInput).toHaveValue("Deliberate override");
    } finally {
      release();
    }
    console.log(
      "API setup, bundled guide, separate key totals, share bounds, long source labels, automatic and explicit session mapping, restart",
    );
  },
  { env: { ATLAS_USER_HOME: home, NODE_OPTIONS: preload("providers.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
