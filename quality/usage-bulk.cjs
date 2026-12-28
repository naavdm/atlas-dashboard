// Private generated records only. Uses the real local connection and browser
// surfaces. Run after npm run build on an isolated loopback test host.
const { run, assert, expect, scratch, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { appendFileSync, mkdirSync, readFileSync, writeFileSync, renameSync } = require("node:fs");
const { randomUUID } = require("node:crypto");
const { join } = require("node:path");
const home = join(scratch, "fixture");
const folder = join(home, ".claude", "projects", "synthetic");
mkdirSync(folder, { recursive: true });
const now = Date.now() - 1e4;
const secret = "SYNTHETIC-" + randomUUID();
for (let index = 0; index < 100; index++) {
  const records = Array.from({ length: 100 }, (_, j) => {
    const n = index * 100 + j;
    return JSON.stringify({
      type: "assistant",
      sessionId: secret + "-session-" + Math.floor(n / 10),
      timestamp: new Date(now - 60000 * n).toISOString(),
      cwd: "/private/" + secret + "/work" + index,
      message: {
        id: secret + "-" + n,
        role: "assistant",
        content: secret,
        model: "test-" + (n % 4),
        usage: {
          input_tokens: 120,
          output_tokens: 30,
          cache_read_input_tokens: 20,
          cache_creation_input_tokens: 0,
        },
      },
    });
  });
  writeFileSync(join(folder, index + ".jsonl"), records.join("\n") + "\n");
}
run(
  async ({ p, visit, post, get, ep, button, label, shot }) => {
    const config = {
      id: randomUUID(),
      source: "claude",
      label: "Bench",
      enabled: true,
      target: "",
      minutes: 0,
    };
    const source = await post(ep("connections"), { action: "connect", config });
    assert.equal(source.sources[0].data?.usage.length, 10000);
    assert(!JSON.stringify(source).includes(secret));
    const history = source.sources[0].data.usage.toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at));
    const session = history[0].session;
    const caption = "claude · " + config.id.slice(0, 8) + " / " + session;
    const stats = p.locator(".st-stat");
    await p.addInitScript({ path: require.resolve("axe-core") });
    await p.addInitScript(() => {
      // Playwright's click/fill wall time includes browser scheduling, locator
      // checks and transport. Measure the actual session field separately.
      window.sessionLookups = [];
      document.addEventListener("input", (event) => {
        if (event.target.getAttribute("list") !== "usage-scope-session") return;
        const start = performance.now();
        document.addEventListener("input", () => queueMicrotask(() => {
          window.sessionLookups.push({
            elapsed: Math.round((performance.now() - start) * 10) / 10,
            options: document.querySelectorAll("#usage-scope-session option").length,
          });
        }), { once: true });
      }, true);
    });
    await visit("/#usage");
    await expect(stats.nth(1)).toContainText("10,000 records");
    await expect(stats.nth(0)).toContainText("1,700,000 total");
    await expect(stats.nth(2)).toContainText("No charges reported");
    const timing = async () =>
      p.evaluate(async () => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return Math.round(performance.now());
      });
    const start = await timing();
    const values = p.locator(".st-ledger");
    await expect(values).toHaveCount(15);
    await label("Group by").selectOption("model");
    await expect(p.locator(".st-rank")).toHaveCount(4);
    const group = await timing();
    await button("Filters").click();
    const modal = p.getByRole("dialog");
    const field = modal.getByLabel("Session", { exact: true });
    await field.fill(session);
    const choice = modal.locator("#usage-scope-session option");
    await expect(choice).toHaveCount(1);
    await expect(choice).toHaveAttribute("value", caption);
    await field.fill(caption);
    const filter = await timing();
    await button("Apply filters").click();
    await expect(values).toHaveCount(10);
    const applied = await timing();
    const lookups = await p.evaluate(() => window.sessionLookups);
    assert(lookups.length >= 2 && lookups.at(-1).options === 1);
    await expect(button("Session · " + caption + " ×")).toBeVisible();
    await button("Clear filters").click();
    await expect(values).toHaveCount(15);
    // Search beyond the first 100 suggestions. A partial ID may narrow the
    // options but cannot be applied, while a unique full ID can be pasted.
    const last = history.at(-1).session;
    const lastCaption = "claude · " + config.id.slice(0, 8) + " / " + last;
    const desktop = p.viewportSize();
    await p.setViewportSize({ width: 360, height: 740 });
    await button("Filters").click();
    await expect(button("Apply filters")).toBeInViewport({ ratio: 0.99 });
    await expect(button("Reset")).toBeInViewport({ ratio: 0.99 });
    await expect(choice).toHaveCount(100);
    await expect(choice.first()).toHaveAttribute("value", caption);
    assert(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await field.fill(last.slice(0, 8));
    await expect(field).toBeInViewport();
    await expect(button("Apply filters")).toBeInViewport({ ratio: 0.99 });
    await button("Apply filters").click();
    await expect(modal.getByRole("alert")).toBeVisible();
    await expect(modal.getByRole("alert")).toBeInViewport();
    await expect(field).toBeFocused();
    await expect(field).toHaveAccessibleDescription(/Choose one session/);
    await shot("ambiguous");
    await field.fill(last);
    await expect(choice).toHaveAttribute("value", lastCaption);
    await expect(modal.getByRole("alert")).toHaveCount(0);
    assert.deepEqual(await check(p), []);
    await button("Apply filters").press("Enter");
    await expect(values).toHaveCount(10);
    await expect(button("Session · " + lastCaption + " ×")).toBeVisible();
    await button("Clear filters").click();
    await p.setViewportSize(desktop);
    const find = label("Find usage");
    await find.fill(last.toUpperCase());
    await expect(values).toHaveCount(10);
    await find.fill(secret);
    await expect(values).toHaveCount(0);
    await find.fill("");
    await expect(values).toHaveCount(15);
    await p.locator(".usage-sources > summary").click();
    await p.locator(".st-title").first().scrollIntoViewIfNeeded();
    await shot("synthetic-large");
    const measuredRefresh = async () => {
      await expect(button("Refresh Bench")).toBeVisible();
      const [response] = await Promise.all([
        p.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith(ep("connections"))),
        button("Refresh Bench").click(),
      ]);
      const body = await response.text();
      assert(!body.includes(secret));
      return { bytes: Buffer.byteLength(body), source: JSON.parse(body).sources[0] };
    };
    const unchanged = await measuredRefresh();
    assert(unchanged.bytes < 4096);
    assert.equal(unchanged.source.data.usage.length, 0);
    await expect(p.locator(".usage-sources")).toContainText("100 of 100 files reused", { timeout: 20000 });
    const warmed = await get(ep("connections"));
    assert.equal(warmed.sources[0].data.coverage.reused, 100);
    await p.waitForTimeout(1050);
    // Move the entire projects folder away, so it cannot produce an empty
    // but successful snapshot. A failed refresh must retain the last reading.
    const path = join(home, ".claude", "projects");
    renameSync(path, path + "-hold");
    await button("Refresh Bench").click();
    await expect(p.locator(".usage-sources .st-warn").first()).toBeVisible();
    await expect(stats.nth(1)).toContainText("10,000 records");
    renameSync(path + "-hold", path);
    await p.waitForTimeout(1050);
    await button("Refresh Bench").click();
    await expect(p.locator(".usage-sources .st-warn")).toHaveCount(0, { timeout: 20000 });
    await expect(stats.nth(1)).toContainText("10,000 records");
    const recovered = await get(ep("connections"));
    assert(!recovered.sources[0].error);
    assert(!JSON.stringify(recovered).includes(secret));
    await p.waitForTimeout(1050);
    // One new response evicts one old response at the cap. The browser
    // receives that one counter and exact indices of the remaining rows.
    // Keep an active search during the patch. A stale index would miss the
    // new model and silently attach the previous session to its row.
    await find.fill("test-");
    await expect(stats.nth(1)).toContainText("10,000 records");
    appendFileSync(join(folder, "0.jsonl"), JSON.stringify({
      type: "assistant",
      sessionId: secret + "-session-new",
      timestamp: new Date().toISOString(),
      cwd: "/private/" + secret + "/work0",
      message: {
        id: secret + "-new",
        role: "assistant",
        content: secret,
        model: "test-new",
        usage: {
          input_tokens: 140,
          output_tokens: 30,
          cache_read_input_tokens: 20,
          cache_creation_input_tokens: 0,
        },
      },
    }) + "\n");
    const appended = await measuredRefresh();
    assert(appended.bytes < 100000);
    assert.equal(appended.source.data.usage.length, 1);
    assert.deepEqual(appended.source.usagePatch.runs, [[-1, 1], [0, 9999]]);
    assert(appended.bytes < 4096);
    await expect(stats.nth(0)).toContainText("1,700,020 total");
    await expect(stats.nth(1)).toContainText("10,000 records");
    const fresh = appended.source.data.usage[0];
    await find.fill("test-new");
    await expect(values).toHaveCount(1);
    await expect(values).toContainText("test-new");
    await p.locator(".usage-tools > summary").click();
    const [download] = await Promise.all([p.waitForEvent("download"), button("Export CSV").click()]);
    const csv = readFileSync(await download.path(), "utf8");
    assert.equal(csv.split("\n").length, 2);
    assert(csv.includes("test-new") && !csv.includes(secret));
    await find.fill("");
    await button("Filters").click();
    await field.fill(fresh.session);
    await expect(choice).toHaveCount(1);
    await button("Apply filters").click();
    await expect(values).toHaveCount(1);
    await expect(values).toContainText("test-new");
    await button("Clear filters").click();
    // A separate ledger can reuse an ID. A bare ambiguous ID must never
    // attribute both records or silently select the first connection.
    const manual = {
      id: randomUUID(),
      provider: "Manual",
      model: "different-model",
      session: fresh.session,
      agent: "",
      project: "Other project",
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
      kind: "estimate",
      cost: null,
      at: new Date().toISOString(),
    };
    await post(ep("planner"), {
      expectedRevision: (await get(ep("planner"))).revision,
      requestId: randomUUID(),
      change: { action: "usageImport", id: randomUUID(), entries: [manual] },
    });
    await p.reload();
    await expect(stats.nth(1)).toContainText("10,001 records", { timeout: 20000 });
    await button("Filters").click();
    await field.fill(fresh.session);
    await expect(choice).toHaveCount(2);
    await button("Apply filters").click();
    await expect(modal.getByRole("alert")).toBeVisible();
    await field.fill("claude · " + config.id.slice(0, 8) + " / " + fresh.session);
    await button("Apply filters").click();
    await expect(values).toHaveCount(1);
    await expect(values).toContainText("test-new");
    await find.fill("test-new");
    await values.click();
    await modal.getByLabel("Project", { exact: true }).fill("Reassigned project");
    await button("Assign session").click();
    await expect(modal).toHaveCount(0, { timeout: 20000 });
    await find.fill("Reassigned project");
    await expect(values).toHaveCount(1);
    await expect(values).toContainText("test-new");
    await button("Clear filters").click();
    await find.fill(fresh.session);
    await expect(values).toHaveCount(2);
    await expect(values.filter({ hasText: "test-new" })).toContainText("Reassigned project");
    await expect(values.filter({ hasText: "different-model" })).toContainText("Other project");
    const measurements = {
      unchangedBytes: unchanged.bytes,
      appendBytes: appended.bytes,
      rows: 10000,
      sessions: 1000,
      files: 100,
      navigationToOverviewMs: start,
      changeGroupingMs: group - start,
      openAndFindSessionMs: filter - group,
      applySessionFilterMs: applied - filter,
      sessionInputToDomMs: lookups.map((item) => item.elapsed),
    };
    save("measurements.json", measurements);
    assert.deepEqual(await check(p), []);
    console.log("Generated usage, indexed refresh, missing source and recovery verified.", measurements);
  },
  { env: { ATLAS_USER_HOME: home }, timezoneId: "UTC" },
).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
