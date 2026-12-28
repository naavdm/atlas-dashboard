const { run, assert, expect, scratch } = require("./harness.cjs");
const { DatabaseSync } = require("node:sqlite");
const { check } = require("./audit.cjs");
const { measure } = require("./screen-tools.cjs");
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const home = join(scratch, "interval-test");
mkdirSync(join(home, ".codex"), { recursive: true });
const file = join(home, ".codex/state_5.sqlite");
const db = new DatabaseSync(file);
db.exec("create table threads (id, model_provider,cwd,model,tokens_used,updated_at,rollout_path);");
const thread = crypto.randomUUID();
const dir = join(home, ".codex", "sessions", "2026", "01", "01");
mkdirSync(dir, { recursive: true });
const rollout = join(dir, "rollout-2026-01-01T00-00-00-" + thread + ".jsonl");
writeFileSync(
  rollout,
  JSON.stringify({
    timestamp: new Date().toISOString(),
    type: "event_msg",
    payload: {
      type: "token_count",
      info: {
        total_token_usage: {
          total_tokens: 11000,
          input_tokens: 9900,
          output_tokens: 1100,
          cached_input_tokens: 4101,
          reasoning_output_tokens: 217,
        },
      },
    },
  }) + "\n",
);
db.prepare("insert into threads values (?,?,?,?,?,?,?)").run(
  thread,
  "Provider",
  "/code/tools",
  "Model X",
  11000,
  Math.floor(Date.now() / 1000),
  rollout,
);
for (const name of ["desktop", "other"])
  db.prepare("insert into threads values (?,?,?,?,?,?,?)").run(
    crypto.randomUUID(),
    "Provider",
    "/code/" + name,
    "Model Y",
    0,
    Math.floor(Date.now() / 1000) - 259200,
    null,
  );
db.close();
run(
  async ({ p, visit, button, label, shot, get, post, ep, restart, ready }) => {
    const config = {
      id: crypto.randomUUID(),
      enabled: true,
      label: "Test Codex",
      source: "codex",
      target: "cli",
      minutes: 0,
    };
    await p.addInitScript({ path: require.resolve("axe-core") });
    const save = async (change) => {
      const expectedRevision = (await get(ep("planner"))).revision;
      return post(ep("planner"), { expectedRevision, requestId: crypto.randomUUID(), change });
    };
    for (const [i, name] of ["Orbit", "Companion"].entries()) {
      await post(ep("projects"), {
        action: "saveProject",
        expectedRevision: i,
        requestId: crypto.randomUUID(),
        previous: null,
        project: {
          name,
          color: "mint",
          cover: null,
          target: null,
          release: "",
          repository: "",
          links: [],
          milestones: [],
        },
      });
    }
    const result = await post(ep("connections"), { action: "connect", config });
    const main = result.sources[0].data.usage.find((r) => r.project === "tools").session;
    const jobId = crypto.randomUUID();
    await save({
      action: "assignments",
      data: { id: crypto.randomUUID(), source: "codex",origin:config.id, project: "", session: main, jobId },
    });
    for (const [match, project] of [
      ["tools", "Orbit"],
      ["desktop", "Companion"],
    ]) {
      await save({
        action: "rules",
        data: {
          id: crypto.randomUUID(),
          origin: config.id,
          label: config.label,
          field: "folder",
          match,
          project,
        },
      });
    }
    await visit("/#integrations");
    const manage = button("Manage Test Codex");
    await manage.click();
    const checkbox = label("Measure token changes between checks");
    await checkbox.check();
    const details = label("Keep session breakdowns");
    await expect(details).not.toBeChecked();
    await details.check();
    await label("Include local token details").check();
    await button("Save changes").click();
    await p.getByRole("dialog").waitFor({ state: "detached" });
    assert.deepEqual((await get(ep("connections"))).sources[0].intervals.windows, []);
    const source = (await get(ep("connections"))).sources[0];
    assert.equal(source.data.usage.find((u) => u.session === main).cacheRead, 4101);
    await visit("/#usage");
    await p.locator(".usage-analysis > summary").click();
    await expect(p.getByText("217", { exact: true })).toBeVisible();
    await shot("breakdown");
    const data = new DatabaseSync(file);
    data.exec(
      "update threads set tokens_used=case cwd when '/code/tools' then 11420 when '/code/desktop' then 215 else 140 end",
    );
    data.close();
    await restart();
    await p.reload();
    await ready();
    await button("Check counters").click();
    await expect(p.getByText("775 tokens across 1 recorded interval", { exact: true })).toBeVisible();
    await expect(p.getByRole("slider", { name: "Observed token increases" })).toHaveAttribute(
      "aria-valuetext",
      /775/,
    );
    const observed = p.getByRole("slider", { name: "Observed token increases" });
    await observed.press("Enter");
    await expect(p.getByText(/775 tokens in 3 sessions/)).toBeVisible();
    const growth = p.getByRole("region", { name: "Session increases" });
    await expect(growth).toContainText("Growth in this interval");
    await button("Close interval").click();
    await p.getByRole("checkbox", { name: /Selected dates/ }).check();
    await expect(p.getByText(/0 excluded/)).toBeVisible();
    const [csv] = await Promise.all([p.waitForEvent("download"), button("Export intervals").click()]);
    const content = readFileSync(await csv.path(), "utf8");
    assert.equal(content.split("\n").length, 2);
    assert(content.endsWith(",775,3,0,0"));
    assert(!content.includes(main));
    assert(!content.includes("Orbit"));
    assert(!content.includes(thread));
    const observe = p.getByRole("combobox", { name: "Observation window" });
    await observe.selectOption("latest");
    await expect(p.getByText(/between checks$/, { exact: false })).not.toHaveCount(0);
    await expect(growth).toContainText("Where tokens increased");
    await observe.selectOption("overnight");
    await expect(p.getByText(/Default hours 22:00/)).toBeVisible();
    await observe.selectOption("custom");
    await label("Observe until").fill("2000-01-01T10:00");
    await expect(p.getByText(/Choose a valid period/)).toBeVisible();
    await expect(button("Export intervals")).toHaveCount(0);
    await label("Observe until").fill("2099-12-31T23:59");
    await expect(growth).toContainText("Where tokens increased");
    await observe.selectOption("all");
    const orbit = growth.getByRole("button", { name: /Orbit.*420/ });
    await expect(orbit).toBeVisible();
    await expect(growth.getByRole("button", { name: /Companion.*215/ })).toBeVisible();
    await expect(growth.getByRole("button", { name: /Unmatched sessions.*140/ })).toBeVisible();
    const showPanel = async () =>
      growth.evaluate((e) => e.closest(".st-panel").scrollIntoView({ block: "center" }));
    await showPanel();
    await shot("intervals");
    const violations = await check(p);
    assert.deepEqual(violations, []);
    await orbit.click();
    const session = growth.getByRole("button", { name: new RegExp(main) });
    await expect(session).toContainText("Saved rule");
    await session.click();
    const modal = p.getByRole("dialog", { name: "Assign session" });
    await expect(modal).toBeVisible();
    await modal.getByLabel("Session project").selectOption("Companion");
    await shot("reassign");
    assert.deepEqual(await check(p), []);
    await button("Save session project").click();
    await expect(modal).toHaveCount(0);
    await expect(session).toContainText("Session assignment");
    const current = async () =>
      (await get(ep("planner"))).assignments.find((a) => a.data.session === main).data;
    assert.equal((await current()).jobId, jobId);
    assert.equal((await current()).project, "Companion");
    await restart();
    await p.reload();
    await ready();
    // Manual-only connections have no in-memory source snapshot after restart.
    await expect(growth.getByRole("button", { name: /Companion.*420/ })).toBeVisible();
    await button("Check counters").click();
    await growth.getByRole("button", { name: /Companion.*635/ }).click();
    await expect(session).toContainText("Session assignment");
    await observe.selectOption("custom");
    await label("Observe until").fill("2099-12-31T23:59");
    for (const [width, height] of [
      [320, 740],
      [768, 1024],
      [1280, 720],
      [2560, 1440],
      [375, 812],
    ]) {
      await p.setViewportSize({ width, height });
      await p.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      assert.deepEqual(await p.evaluate(measure), { boxes: [], offscreen: [], overflow: false });
    }
    await growth.evaluate((e) => e.scrollIntoView({ block: "center" }));
    assert(await growth.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
    await shot("sessions-phone");
    assert.deepEqual(await check(p), []);
    await session.click();
    await modal.getByLabel("Session project").selectOption("");
    await button("Save session project").click();
    await expect(modal).toHaveCount(0);
    await growth.getByRole("button", { name: "All projects" }).click();
    await expect(orbit).toBeVisible();
    assert.equal((await current()).jobId, jobId);
    assert.equal((await current()).project, "");
    await p.setViewportSize({ width: 1440, height: 940 });
    await visit("/#settings");
    await p.getByRole("radio", { name: "Ion", exact: true }).check();
    await visit("/#usage");
    await expect(orbit).toBeVisible();
    await showPanel();
    await shot("intervals-ion");
    assert.deepEqual(await check(p), []);
    await button("Counter settings").click();
    await expect(details).toBeChecked();
    await details.uncheck();
    await button("Save changes").click();
    await expect(p.getByRole("dialog")).toHaveCount(0);
    const aggregate = (await get(ep("connections"))).sources[0].intervals.windows[0];
    assert.equal(aggregate.tokens, 775);
    assert.equal(aggregate.increases, undefined);
    await visit("/#integrations");
    await manage.click();
    await checkbox.uncheck();
    await label("Include local token details").uncheck();
    await button("Save changes").click();
    await p.getByRole("dialog").waitFor({ state: "detached" });
    assert.equal((await get(ep("connections"))).sources[0].intervals, undefined);
    console.log(
      "Observed changes, opted-in breakdowns, live project correction, exact windows, export, restart, purging, mobile and axe passed.",
    );
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
