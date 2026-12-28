// Isolated synthetic usage and quota. No CLI, provider credential or external request.
const { run, expect, assert } = require("./harness.cjs");
const { randomUUID } = require("node:crypto");
const { check } = require("./audit.cjs");
const { measure } = require("./screen-tools.cjs");
const { writeFileSync } = require("node:fs");
run(
  async ({ p, visit, button, label, post, get, ep, ready, restart, shot, root, companyId }) => {
    const now = Date.now() - 4000,
      hour = 3600000,
      day = hour * 24;
    const reset = now + 3 * day,
      key = "atlas.claude.v1:" + companyId;
    const readings = Array.from({ length: 120 }, (_, i) => ({
      minutes: 10080,
      at: now - (120 - i) * hour,
      reset: i < 24 ? reset - 7 * day : reset,
      used: i < 24 ? 59 + i * 0.8 : 8 + (i - 24) * 0.39,
    }));
    function quota(age = 0) {
      writeFileSync(
        root + "/claude-quota.json",
        JSON.stringify({
          at: now - age,
          windows: [
            { minutes: 10080, reset, used: 46 },
            { minutes: 300, reset: now + 2 * hour, used: 26 },
          ],
        }),
        { mode: 0o600 },
      );
    }
    quota();
    await p.addInitScript({ path: require.resolve("axe-core") });
    await p.addInitScript(
      ({ key, readings }) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(readings));
      },
      { key, readings },
    );
    const entries = Array.from({ length: 240 }, (_, i) => ({
      id: randomUUID(),
      provider: i % 3 === 0 ? "Anthropic" : "OpenAI",
      model: i % 3 === 0 ? "claude-sonnet-4-6" : "gpt-5.3-codex",
      agent: i % 2 ? "Claude Code" : "Codex",
      session: "build-" + Math.floor(i / 4),
      project: ["Release", "Orbit", "Orbit", "Client", "Website", "Documentation", "Tools"][i % 7],
      jobId: i % 7 === 0 ? "QA" : undefined,
      input: Math.round(14000 * ((i % 13) + 1)),
      output: 4300 * ((i % 11) + 1),
      cacheRead: 450,
      cacheWrite: 0,
      reasoning: 300,
      tools: i % 23,
      calls: 1,
      kind: i === 3 ? "subscription" : i % 3 ? "billed" : "estimate",
      cost: i === 3 ? 15 : i % 3 === 0 ? null : (i % 11) * 0.043,
      at: new Date(now - i * 6 * hour).toISOString(),
    }));
    await post(ep("planner"), {
      expectedRevision: 0,
      requestId: randomUUID(),
      change: { action: "usageImport", id: randomUUID(), entries },
    });
    await visit("/#usage");
    const modal = p.getByRole("dialog");
    await expect(p.locator(".usage-change")).toBeVisible();
    await expect(p.locator(".usage-trend-summary")).toContainText("30/30");
    // All 240 readings are within 60 days. One measurement at the edge
    // of a selected window cannot establish a full comparison.
    await label("Additional periods").selectOption("custom");
    await label("From").fill(new Date(now - 57 * day).toISOString().slice(0, 10));
    await expect(p.locator(".usage-change")).toHaveCount(0);
    await expect(p.locator(".usage-trend-summary")).toContainText("at least 70% of days");
    await expect(p.locator(".usage-trend-summary")).not.toContainText("No comparison data");
    await button("This week").click();
    await label("Group by").selectOption("model");
    await button("Yesterday").click();
    await expect(p.locator(".st-ledger")).toHaveCount(4);
    await button("Last week").click();
    await expect(p.locator(".st-stat").nth(1)).toContainText("28 records");
    await label("Additional periods").selectOption("7");
    await label("Additional periods").selectOption("custom");
    await label("From").fill(new Date(now - day * 6).toISOString().slice(0, 10));
    await button("All time").click();
    await button("Filters").click();
    await modal.getByRole("combobox", { name: "Provider", exact: true }).selectOption("OpenAI");
    await modal.getByRole("combobox", { name: "Project", exact: true }).selectOption("Orbit");
    await modal.getByLabel("Only activity in quiet hours").check();
    await modal.getByLabel("Starts").fill("21:00");
    await modal.getByLabel("Ends").fill("12:00");
    await button("Apply filters").click();
    await expect(p.locator(".st-ledger").first()).toContainText("Orbit");
    await expect(p.getByText(/Project lifetime/)).toBeVisible();
    await button("Clear filters").click();
    await button("30 days").click();
    await p.locator(".usage-tools > summary").click();
    await button("Model prices").click();
    await modal.getByRole("button", { name: /gpt-5.3-codex.*Review price/ }).click();
    await expect(label("Input price")).toHaveValue("1.75");
    await expect(modal).toContainText("160 of 160 matching records valued");
    await button("Back to prices").click();
    assert.equal((await get(ep("planner"))).rates.length, 0);
    await button("Add price").click();
    await modal
      .getByRole("combobox", { name: "Choose a recorded model" })
      .selectOption({ label: "Manual · OpenAI · gpt-5.3-codex · Rate available" });
    await button("Use published rate").click();
    await expect(label("Input price")).toHaveValue("1.75");
    await label("Effective from").fill(new Date(now - 61 * day).toISOString().slice(0, 10));
    await expect(modal).toContainText("160 of 160 matching records valued");
    await shot("pricing");
    await button("Save price").click();
    await expect(modal).toContainText("160 records priced");
    await p.keyboard.press("Escape");
    await button("Set budget").click();
    await label("Target in USD").fill("100");
    await modal.getByRole("combobox", { name: "Track against" }).selectOption("equivalent");
    await button("Save target").click();
    await expect(p.locator(".usage-budget")).toContainText("API equivalent");
    await label("Usage metric").selectOption("equivalent");
    await expect(p.locator(".usage-change")).toHaveCount(0);
    await expect(p.locator(".usage-trend-summary")).toContainText("missing, partial or conflicting");
    const graph = p.locator(".st-chart-interact").first();
    await graph.focus();
    await graph.press("Home");
    await expect(graph).toHaveAttribute("aria-valuetext", /record/);
    await graph.press("Enter");
    await expect(p.locator(".usage-record-controls")).toContainText("Clear date");
    assert((await p.locator(".st-ledger").count()) <= 4);
    await expect(p.locator(".st-ledger").first()).toContainText("API equivalent · ");
    await label("Usage metric").selectOption("tools");
    await expect(p.locator(".st-ledger").first()).toContainText(/Tool calls · \d+/);
    await button("Clear filters").click();
    await label("Usage metric").selectOption("total");
    await label("Group by").selectOption("project");
    await p.locator(".usage-values > button").last().click();
    await expect(p.getByText(/Work type · Automation/)).toBeVisible();
    await button("Clear filters").click();
    const jump = p.locator(".usage-quota-jump");
    await expect(jump).toContainText("54% left");
    await jump.click();
    await expect(p.locator(".usage-quota-detail")).toBeFocused();
    const quotaChart = p.locator(".aq-trend svg[role=slider]");
    await expect(quotaChart).toHaveCount(1);
    await expect(p.locator(".aq-reset")).toHaveCount(1);
    await expect(p.locator(".aq-trend polyline")).toHaveCount(1);
    await quotaChart.press("Home");
    await quotaChart.press("PageUp");
    await quotaChart.press("PageUp");
    await expect(quotaChart).toHaveAttribute("aria-valuetext", /after the reset/);
    await expect(p.locator(".aq-pace")).toContainText("points per hour");
    await shot("quota-reset");
    await quotaChart.press("End");
    const another = readings.slice(-1).map((row) => ({ ...row, at: Date.now() - 500, used: 49 }));
    await p.evaluate(
      ({ key, another }) => {
        const fresh = JSON.stringify(another);
        localStorage.setItem(key, fresh);
        window.dispatchEvent(new StorageEvent("storage", { key, newValue: fresh }));
      },
      { key, another },
    );
    await expect(quotaChart).toHaveCount(0);
    await p.reload();
    await ready();
    await expect(p.locator(".usage-budget")).toContainText("API equivalent");
    await p.evaluate(() => document.fonts.ready);
    for (const [width, height] of [
      [1440, 940],
      [1850, 896],
      [2515, 1283],
      [962, 560],
      [390, 844],
      [320, 568],
    ]) {
      await p.setViewportSize({ width, height });
      await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await p
        .locator(".st-title")
        .first()
        .evaluate((e) => e.scrollIntoView({ block: "start" }));
      if ([1440, 390].includes(width)) await shot("usage-" + width);
      const issues = await p.evaluate(measure);
      assert.deepEqual(
        issues,
        { boxes: [], offscreen: [], overflow: false },
        "Layout " + width + " " + JSON.stringify(issues),
      );
    }
    await p.setViewportSize({ width: 1440, height: 940 });
    const audit = await check(p);
    assert.deepEqual(audit, []);
    await restart();
    await p.reload();
    await ready();
    await expect(p.locator(".usage-values")).toContainText("API equivalent");
    assert.equal((await get(ep("planner"))).rates[0].data.catalog, "2026-12-16");
    await visit("/#widgets");
    await button("Create widget").click();
    const select = (name, value) => modal.getByRole("combobox", { name, exact: true }).selectOption(value);
    await label("Widget title").fill("Measured use");
    await select("Visualization", "number");
    await select("Period", "90");
    const amount = modal.locator(".st-design-total");
    for (const key of ["tokens", "automated", "calls", "tools", "reasoning", "cacheRead", "cacheWrite"]) {
      await select("Data source", key);
      await expect(amount).toBeVisible();
    }
    const usd = (v) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v);
    const fees = entries.reduce((n, r) => n + (r.kind === "subscription" ? r.cost : 0), 0);
    const charges = entries.reduce((n, r) => n + (r.kind === "billed" ? r.cost : 0), 0);
    const equivalent = entries.reduce(
      (n, r) =>
        r.provider === "OpenAI" ? n + (r.input * 1.75 + r.output * 14 + r.cacheRead * 0.175) / 1e6 : n,
      0,
    );
    await select("Data source", "estimate");
    await expect(modal).toContainText("No recorded values");
    for (const [key, value] of [
      ["subscription", fees],
      ["billed", charges],
      ["cost", charges + fees],
      ["equivalent", equivalent],
    ]) {
      await select("Data source", key);
      await expect(amount).toContainText(usd(value));
    }
    await button("Save widget").click();
    await expect(modal).toHaveCount(0);
    assert.equal((await get(ep("planner"))).widgets[0].data.source, "equivalent");
    await visit("/#usage");
    await p.locator(".usage-tools > summary").click();
    await button("Model prices").click();
    await modal.getByRole("button", { name: /OpenAI · gpt-5.3-codex/ }).click();
    await button("Start a new price from today").click();
    await label("Input price").fill("3");
    await label("Pricing source or note").fill("Synthetic custom pricing test");
    await button("Save price").click();
    await expect(modal).toContainText("Synthetic custom pricing test");
    const rates = (await get(ep("planner"))).rates.map((r) => r.data);
    assert.equal(rates.length, 2);
    assert(rates.some((r) => r.catalog === "2026-12-16" && r.input === 1.75));
    assert(rates.some((r) => !r.catalog && r.input === 3 && r.note === "Synthetic custom pricing test"));
    console.log("AI widget counters, charges, fees, recorded spend and equivalent validated.");
    console.log(
      "Usage date filters, quiet hours, comparisons, pricing, budget, bar drill, quota reset, cross-tab history, restart, six viewports and axe passed.",
    );
  },
  { env: { ATLAS_CLAUDE: "1" }, timezoneId: "UTC" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
