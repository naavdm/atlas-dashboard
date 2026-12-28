// Disposable local readers with simulated quota reports. No credentials or live CLI.
const { run, assert, expect, scratch } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { DatabaseSync } = require("node:sqlite");
const { mkdirSync, writeFileSync } = require("node:fs");
const home = scratch + "/quota-profile";
mkdirSync(home + "/.codex", { recursive: true });
mkdirSync(home + "/.claude/projects/work", { recursive: true });

run(async ({ p, visit, button, shot, get, post, ep, companyId, restart, ready }) => {
  const hour = 3600000;
  const before = Date.now() - hour / 4;
  const db = new DatabaseSync(home + "/.codex/state_5.sqlite");
  db.exec("CREATE TABLE threads(id TEXT PRIMARY KEY, model_provider,cwd,model,tokens_used,updated_at)");
  const at = Math.floor((Date.now() - 15000) / 1000);
  db.prepare("INSERT INTO threads VALUES (?,?,?,?,?,?)").run("private-thread", "openai", "/code/Atlas", "gpt-5", 800000, at);
  db.prepare("INSERT INTO threads VALUES (?,?,?,?,?,?)").run("second-thread", "openai", "/code/Orbit", "gpt-5-mini", 900000, at);
  const config = {
    id: crypto.randomUUID(), enabled: true, source: "codex", label: "Codex CLI", target: "cli",
    minutes: 0, intervals: true, intervalDetails: true,
  };
  const path = ep("connections");
  const connected = await post(path, { action: "connect", config });
  await p.waitForTimeout(1150);
  db.exec("UPDATE threads SET tokens_used = tokens_used + CASE WHEN cwd='/code/Atlas' THEN 12400 ELSE 5300 END");
  db.close();
  await post(path, { action: "refresh", id: config.id, expectedRevision: connected.sources[0].configRevision, force: true });
  const reader = (await get(path)).sources[0];
  assert.equal(reader.intervals?.windows[0]?.tokens, 17700);
  const end = Date.now();
  const records = [before, before + 1, end].map((time, i) => JSON.stringify({
    type: "assistant", sessionId: "private-name", timestamp: new Date(time).toISOString(), cwd: "/code/Lighthouse",
    message: { id: "private-message-" + i, role: "assistant", model: i === 2 ? "Opus" : "Sonnet", content: "private-prompt",
      usage: { input_tokens: 300, output_tokens: 10 } },
  }));
  writeFileSync(home + "/.claude/projects/work/log.jsonl", records.join("\n") + "\n");
  await post(path, { action: "connect", config: {
    id: crypto.randomUUID(), enabled: true, source: "claude", label: "Claude Code", minutes: 0, target: "",
  } });
  for (const [i, name] of ["Atlas", "Orbit", "Lighthouse", "Retired"].entries()) {
    await post(ep("projects"), {
      action: "saveProject", expectedRevision: i, requestId: crypto.randomUUID(), previous: null,
      project: { name, archived: name === "Retired", color: "mint", cover: null, target: null, release: "", repository: "", links: [], milestones: [] },
    });
  }
  const orbit = reader.data.usage.find((r) => r.project === "Orbit");
  await post(ep("planner"), {
    expectedRevision: 0, requestId: crypto.randomUUID(),
    change: { action: "assignments", data: {
      id: crypto.randomUUID(), source: "codex", origin: reader.config.id,
      project: "Orbit", session: orbit.session,
    } },
  });
  await p.addInitScript({ path: require.resolve("axe-core") });
  let calls = 0;
  await p.route("**/api/workspace/atlas/owner/*quota/**", async (r) => {
    calls++;
    await r.fulfill({ json: { status: "unavailable" } });
  });
  await visit("/#settings");
  const reset = end + 2 * hour;
  const rows = [
    { at: before - 2 * hour, used: 85, reset: before - hour },
    { at: before - 500000, used: 16, reset },
    { at: before, used: 20, reset },
    { at: end, used: 45, reset },
  ].map((point) => ({ minutes: 300, ...point }));
  await p.evaluate(({ id, rows }) => {
    for (const prefix of ["atlas.quota.v1:", "atlas.claude.v1:"]) localStorage.setItem(prefix + id, JSON.stringify(rows));
  }, { id: companyId, rows });
  await visit("/");
  const slider = p.locator(".aq").getByRole("slider");
  const dialog = p.getByRole("dialog", { name: "Quota activity" });
  const close = async () => {
    await button("Close dialog").click();
    await expect(dialog).toHaveCount(0);
  };
  await expect(slider).toHaveAttribute("aria-valuemax", "3");
  const count = calls;
  await slider.press("End");
  await slider.press("Enter");
  await expect(dialog).toContainText("17,700 tokens");
  await expect(dialog).toContainText("Down 25 percentage points");
  await expect(dialog).toContainText("Orbit");
  await expect(dialog).toContainText("12,400 tokens");
  await expect(dialog).not.toContainText(/private-|812,400|905,300/);
  const assign = dialog.getByRole("button", { name: /^Assign project for session/ });
  const undo = dialog.getByRole("button", { name: /^Undo for session/ });
  const select = dialog.getByRole("combobox", { name: "Session project" });
  const rowsUI = dialog.getByRole("list", { name: "Session activity" });
  const links = async () => (await get(ep("planner"))).assignments.map(({ data }) => data);
  await expect(assign).toHaveCount(1);
  await assign.press("Enter");
  await expect(select).toBeFocused();
  await expect(button("Link project")).toBeDisabled();
  await select.selectOption("Atlas");
  await button("Cancel").click();
  await expect(assign).toBeFocused();
  assert.equal((await links()).length, 1);
  await assign.click();
  await select.selectOption("Atlas");
  await shot("assign");
  assert.deepEqual(await check(p), []);
  await p.route("**/owner/planner/*", async (r) => {
    if (r.request().method() === "POST") await r.fulfill({ status: 503, json: { error: "Save unavailable" } });
    else await r.continue();
  });
  await button("Link project").click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  assert.equal((await links()).length, 1);
  await p.unroute("**/owner/planner/*");
  await button("Link project").evaluate((el) => {
    el.addEventListener("click", () => performance.mark("link-start"), { once: true });
    const onFocus = (e) => {
      if (!e.target.closest?.('button[aria-label^="Undo for session"]')) return;
      document.removeEventListener("focusin", onFocus);
      performance.mark("link-end");
    };
    document.addEventListener("focusin", onFocus);
  });
  await button("Link project").click();
  await expect(undo).toBeFocused();
  console.log("Click to Undo focus (one local sample, ms)",
    await p.evaluate(() => performance.measure("assignment", "link-start", "link-end").duration.toFixed(1)));
  await expect(rowsUI).toContainText("Atlas");
  await expect(dialog).toContainText("17,700 tokens");
  await shot("linked");
  assert.equal((await links()).length, 2);
  await undo.press("Enter");
  await expect(assign).toBeFocused();
  await expect(rowsUI).toContainText("Unassigned");
  assert.deepEqual((await links()).map((r) => r.project), ["Orbit"]);
  // A second client saves a different choice while the picker is open.
  // The stale submit must not overwrite it or offer to undo it.
  await assign.click();
  await select.selectOption("Orbit");
  const concurrentId = crypto.randomUUID();
  await post(ep("planner"), {
    expectedRevision: (await get(ep("planner"))).revision, requestId: crypto.randomUUID(),
    change: { action: "assignments", data: {
      id: concurrentId, source: "codex", origin: reader.config.id,
      session: reader.data.usage.find((r) => r.project === "Atlas").session, project: "Atlas",
    } },
  });
  await button("Link project").click();
  await expect(rowsUI).toContainText("Atlas");
  await expect(select).toHaveCount(0);
  await expect(undo).toHaveCount(0);
  assert.equal((await links()).find((r) => r.id === concurrentId)?.project, "Atlas");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await shot("conflict");
  assert.deepEqual(await check(p), []);
  await button("Earlier interval").click();
  await expect(dialog).toContainText("No matching session activity");
  await button("Include nearby readings").click();
  await expect(dialog).toContainText("17,700 tokens");
  await expect(dialog).toContainText("Down 29 percentage points");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await button("Return to selected interval").click();
  await expect(dialog).toContainText("No matching session activity");
  await button("Earlier interval").click();
  await expect(dialog).toContainText("Reset boundary");
  await expect(button("Include nearby readings")).toHaveCount(0);
  await expect(button("Earlier interval")).toBeDisabled();
  await button("Later interval").click();
  await p.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(slider).toBeFocused();
  await expect(slider).toHaveAttribute("aria-valuenow", "2");
  await slider.press("Enter");
  await expect(dialog).toContainText("Down 4 percentage points");
  await close();
  assert.equal(calls, count);
  await visit("/#usage");
  await button("Explore latest drop").click();
  await expect(dialog).toContainText("17,700 tokens");
  await expect(rowsUI).toContainText("Atlas");
  await expect(undo).toHaveCount(0);
  await close();
  await p.locator(".aq select").selectOption("claude");
  await expect(slider).toHaveAttribute("aria-valuemax", "3");
  await slider.scrollIntoViewIfNeeded();
  const box = await slider.boundingBox();
  await slider.click({ position: { x: box.width * 0.94, y: box.height / 2 } });
  await expect(dialog).toContainText("620 tokens");
  await expect(dialog).toContainText("Sonnet");
  await expect(rowsUI).toContainText("Opus");
  await expect(assign).toHaveCount(1);
  await p.setViewportSize({ width: 320, height: 640 });
  await assign.tap();
  await button("New project").tap();
  const newName = dialog.getByRole("textbox", { name: "Project name" });
  await newName.fill("retired");
  await expect(dialog).toContainText("That project is archived");
  await expect(button("Create project")).toBeDisabled();
  await newName.fill("North Star");
  const create = dialog.getByRole("button", { name: "Create project", exact: true });
  await create.scrollIntoViewIfNeeded();
  await shot("create-mobile");
  assert.deepEqual(await check(p), []);
  assert(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  await create.tap();
  await expect(select).toHaveValue("North Star");
  await expect(button("Link project")).toBeEnabled();
  assert.equal((await links()).length, 2);
  await expect(dialog).toContainText("620 tokens");
  await button("Link project").scrollIntoViewIfNeeded();
  await shot("assign-mobile");
  assert.deepEqual(await check(p), []);
  assert(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  await button("Link project").tap();
  await expect(undo).toBeVisible();
  await expect(rowsUI.getByText("North Star", { exact: true })).toHaveCount(2);
  await expect(dialog).toContainText("620 tokens");
  await p.setViewportSize({ width: 1440, height: 940 });
  await expect(dialog).not.toContainText(/private-|Orbit|Codex CLI/);
  await close();
  await restart();
  // Force a new document even on browsers that reuse the same hash route.
  await p.reload();
  await ready();
  await p.setViewportSize({ width: 320, height: 640 });
  await expect(slider).toHaveAttribute("aria-valuemax", "3");
  const bounds = await slider.boundingBox();
  await slider.tap({ position: { x: bounds.width * 0.93, y: bounds.height / 2 } });
  await expect(dialog).toContainText("Session records haven’t loaded");
  await expect(dialog).not.toContainText("No matching session activity");
  await button("Refresh local sessions").click();
  await expect(dialog).toContainText("620 tokens");
  await expect(dialog).toContainText("North Star");
  await expect(rowsUI.getByText("North Star", { exact: true })).toHaveCount(2);
  assert.equal((await links()).length, 3);
  await shot("claude-mobile");
  assert(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  assert.deepEqual(await check(p), []);
  await close();
  await p.locator(".aq").getByRole("button", { name: "Clear history" }).click();
  await expect(slider).toHaveCount(0);
  await expect(button("Explore latest drop")).toHaveCount(0);
  console.log("Project assignment, cancellation, retry, undo, multiple models, quota selection, whole Codex checks, Claude response bounds, reset, keyboard, touch, restart, clear and axe passed.");
}, { touch: true, env: { ATLAS_USER_HOME: home, ATLAS_CODEX_BIN: home + "/absent/codex", ATLAS_CLAUDE: "1" } })
.catch((error) => { console.error(error); process.exitCode = 1; });
