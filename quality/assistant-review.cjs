// A fresh mobile workspace. The only approved source is a generated usage file.
const { mkdtempSync, mkdirSync, writeFileSync } = require("node:fs");
const { run, expect, assert, save, scratch, preload } = require("./harness.cjs");
const { check } = require("./audit.cjs");

const home = mkdtempSync(scratch + "/assistant-");
mkdirSync(home + "/.atlas-usage");
writeFileSync(
  home + "/.atlas-usage/openai.json",
  JSON.stringify({
    object: "response",
    id: "fixture-local-response",
    model: "Selection fixture",
    created_at: Math.floor(Date.now() / 1000),
    usage: { total_tokens: 4521, input_tokens: 4521, output_tokens: 0 },
  }),
);
const widgets = (...ids) => ids.map((id) => ({ id, lane: "center", size: "medium" }));
const title = "Review workspace settings";
const review = {
  version: 1,
  aims: ["plan", "personal"],
  tracking: "manual",
  tools: ["codex"],
  widgets: widgets("usage", "budget", "distribution", "insight", "customA"),
  create: { tasks: [{ title, today: true }] },
};
const findings = {};
run(
  async ({ p, visit, button, ready, shot, restart, get }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const writes = [];
    p.on("request", (r) => {
      if (r.method() !== "POST" || !r.url().includes("/connections/")) return;
      const { action, config, id, force } = r.postDataJSON();
      writes.push({ action, id: config?.id ?? id, force });
    });
    const panel = p.locator(".az-wizard");
    const map = panel.locator(".az-map");
    const edited = panel.locator(".az-source").filter({ hasText: "OpenAI usage file" });
    const reminder = p.getByRole("checkbox", { name: /Remember unconnected/ });
    const input = p.locator("#az-proposal");
    const tool = p.getByRole("combobox", { name: "Add a tool", exact: true });
    const mode = p.getByRole("combobox", { name: "Tracking for this plan", exact: true });
    const inspect = async (name) => {
      await p.evaluate(() => document.fonts.ready);
      await shot(name);
      findings[name] = await check(p);
      save("audit.json", findings);
      assert.deepEqual(
        findings[name].filter((v) => ["serious", "critical"].includes(v.impact)),
        [],
      );
      assert(
        await panel.evaluate((el) =>
          [el.closest("dialog"), el.querySelector(".az-stage")].every(
            (box) => box.scrollWidth <= box.clientWidth + 1,
          ),
        ),
      );
    };
    await visit();
    await p.getByRole("button", { name: /Set up Atlas with AI/ }).tap();
    await expect(input).toBeVisible();
    await ready();
    const id = (await get("/api/companies"))[0].id;
    const path = (kind) => "/api/workspace/atlas/owner/" + kind + "/" + id;
    const connected = async () => (await get(path("connections"))).sources.map((s) => s.config.source);
    await input.fill(JSON.stringify({ version: 1, aims: ["usage"], tools: ["PrivateRejectedValue"] }));
    await button("Review plan").tap();
    await expect(panel).toContainText("12 unique integration IDs");
    await input.fill(JSON.stringify({ version: 1, aims: ["usage"], widgets: widgets("usage") }));
    await button("Review plan").tap();
    await expect(panel).toContainText("alternative layout");
    await expect(tool).toBeVisible();
    await button("Back").tap();

    const tools = [
      "codex",
      "hermes",
      "github",
      "claude",
      "gitlab",
      "openai",
      "anthropic",
      "cursor",
      "dropbox",
      "oneDrive",
      "openrouter",
      "openclaw",
    ];
    await input.fill(JSON.stringify({ version: 1, aims: ["usage"], tools }));
    await button("Review plan").tap();
    await expect(tool).toBeDisabled();
    await button("Remove Codex sessions from plan").tap();
    await expect(tool).toBeEnabled();
    await button("Back").tap();

    await input.fill(JSON.stringify(review));
    await button("Review plan").tap();
    await expect(mode).toHaveValue("manual");
    await expect(button("Log usage")).toBeVisible();
    await expect(panel).toContainText("By hand takes priority");
    await expect(tool).toHaveCount(0);
    await expect(panel.locator(".az-source")).toHaveCount(0);
    await expect(reminder).toHaveCount(0);
    await expect(map).toContainText("Task distribution");
    await expect(map).toContainText("Atlas Insight");
    await expect(map).not.toContainText("AI Usage");
    const why = panel.locator("summary").filter({ hasText: "Why some widgets" });
    await why.tap();
    await expect(panel.getByText(/Widget Library/)).toBeVisible();
    await expect(panel.getByText(/Log tokens or select/)).toBeVisible();
    await inspect("manual");
    await button("By hand · 1 tool left out").tap();
    await expect(panel.getByRole("heading", { name: "Connections", exact: true })).toBeFocused();
    const wearable = panel.locator("summary").filter({ hasText: "Set up a wearable" });
    await expect(wearable).toHaveCount(0);
    await mode.selectOption("include");
    await wearable.tap();
    await button("Garmin Connect").tap();
    await button("Set up Garmin Connect").tap();
    await expect(p.locator("dialog[open]")).toHaveCount(2);
    await p.keyboard.press("Escape");
    await expect(p.locator("dialog[open]")).toHaveCount(1);
    await wearable.tap();
    await expect(panel.locator(".az-source")).toContainText("In proposal");
    await reminder.check();
    await tool.selectOption("openai");
    await expect(reminder).not.toBeChecked();
    await expect(edited).toContainText("Added by you");
    await button("Back").tap();
    assert.deepEqual(JSON.parse(await input.inputValue()), review);
    await button("Review plan").tap();
    await expect(edited).toContainText("Added by you");
    await p.setViewportSize({ width: 320, height: 680 });
    await tool.scrollIntoViewIfNeeded();
    await inspect("tools");
    await button("Remove Codex sessions from plan").tap();
    await expect(tool).toBeFocused();
    assert.deepEqual(await connected(), []);
    assert.deepEqual(writes, []);
    await edited.getByRole("button", { name: "Connect", exact: true }).tap();
    await expect(button("Connect and check")).toBeVisible();
    assert.deepEqual(writes, []);
    await button("Connect and check").tap();
    await button("Done").tap();
    await expect(edited).toContainText("Manage");
    await expect(map).toContainText("AI Usage");
    await expect(map).toContainText("AI budget");
    assert.deepEqual(await connected(), ["openai"]);
    const approved = (await get(path("connections"))).sources[0].config.id;
    assert.deepEqual(writes, [{ action: "connect", id: approved, force: undefined }]);
    await button("Remove OpenAI usage file from plan").tap();
    await expect(map).not.toContainText("AI Usage");
    assert.deepEqual(await connected(), ["openai"]);
    await tool.selectOption("openai");
    await expect(map).toContainText("AI Usage");
    await mode.selectOption("manual");
    await expect(map).not.toContainText("AI Usage");
    await mode.selectOption("include");
    await expect(edited).toContainText("Manage");
    await expect(reminder).toHaveCount(0);
    await button("Live preview").tap();
    await expect(p.getByText(/Previewing does not apply them/)).toBeVisible();
    await expect(p.locator('.az-grid [data-widget="usage"]')).toContainText("Selection fixture");
    await expect(p.locator('.az-grid [data-widget="distribution"]')).toBeVisible();
    await button("Back to review").tap();
    await button("Finish later").tap();
    await button("Save draft and close").tap();
    await expect(panel).toHaveCount(0);
    assert.equal((await get(path("todos"))).items.length, 0);
    await p.goto("about:blank");
    await restart();
    await p.setViewportSize({ width: 1366, height: 840 });
    await visit("/#settings");
    await button("Resume setup").click();
    await expect(edited).toContainText("From saved draft");
    await expect(panel.locator(".az-source")).toHaveCount(1);
    await expect(panel).toContainText("Review the layout for this screen");
    await expect(map).toContainText("AI Usage");
    await inspect("resumed");
    await wearable.click();
    await expect(button("Manual log")).toHaveAttribute("aria-pressed", "true");
    await expect(button("Set up Garmin Connect")).toHaveCount(0);
    await wearable.click();
    await button("Apply changes").click();
    await button("Open Home").click();
    await expect(p.locator('[data-widget="usage"]')).toContainText("Selection fixture");
    await expect(p.locator('[data-widget="budget"]')).toContainText("No matching costs");
    await expect(p.locator('[data-widget="distribution"]')).toBeVisible();
    await expect(p.locator('[data-widget="insight"]')).toBeVisible();
    await expect(p.locator('[data-widget="customA"]')).toHaveCount(0);
    assert.deepEqual(
      (await get(path("todos"))).items.map((t) => t.title),
      [title],
    );
    // The restart can trigger a normal refresh for the one approved source.
    for (const action of writes.slice(1))
      assert.deepEqual(action, { action: "refresh", id: approved, force: false });
    assert.deepEqual(await connected(), ["openai"]);
    console.log(
      "Assistant proposal review, explicit consent, corrections, preview, recovery and budget evidence passed",
    );
  },
  {
    empty: true,
    touch: true,
    viewport: { width: 390, height: 844 },
    env: { ATLAS_USER_HOME: home, NODE_OPTIONS: preload("providers.mjs") },
  },
);
