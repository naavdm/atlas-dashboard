const { run, assert, expect, scratch } = require("./harness.cjs");
const { DatabaseSync } = require("node:sqlite");
const { check } = require("./audit.cjs");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const home = join(scratch, "isolated-codex"),
  root = join(home, ".codex");
const dir = join(root, "sessions", "2026", "03", "28");
const session = crypto.randomUUID();
const path = join(dir, "rollout-2026-03-28T22-00-00-" + session + ".jsonl");
mkdirSync(dir, { recursive: true });
const events = [
  ["2026-03-28T21:15:00Z", 250],
  ["2026-03-28T22:30:00Z", 1000],
  ["2026-03-29T00:15:00Z", 1200],
  ["2026-03-29T03:45:00Z", 3050],
].map(([timestamp, total_tokens]) =>
  JSON.stringify({
    timestamp,
    type: "event_msg",
    payload: {
      type: "token_count",
      info: {
        total_token_usage: { total_tokens, input_tokens: total_tokens - 250, output_tokens: 250 },
      },
    },
  }),
);
writeFileSync(
  path,
  JSON.stringify({ type: "response_item", message: "PRIVATE-TEXT" }) + "\n" + events.join("\n") + "\n",
);
const db = new DatabaseSync(join(root, "state_5.sqlite"));
db.exec("create table threads (id, model_provider,cwd,model,tokens_used,updated_at,rollout_path)");
const insert = db.prepare("INSERT INTO threads VALUES (?,?,?,?,?,?,?)");
insert.run(
  session,
  "OpenAI",
  "/test/atlas",
  "Workshop",
  3050,
  Date.parse("2026-03-29T04:00:00Z") / 1000,
  path,
);
insert.run(
  crypto.randomUUID(),
  "OpenAI",
  "/test/other",
  "Independent",
  25,
  Date.parse("2026-03-28T04:00:00Z") / 1000,
  null,
);
db.close();

run(
  async ({ p, visit, button, post, get, ep, shot }) => {
    const config = {
      id: crypto.randomUUID(),
      enabled: true,
      label: "Codex CLI",
      source: "codex",
      target: "cli",
      minutes: 0,
    };
    await p.addInitScript({ path: require.resolve("axe-core") });
    const requests = [];
    p.on("request", (r) => {
      if (r.url().includes("/codex-counter-dates/")) requests.push(r.postDataJSON());
    });
    const data = await post(ep("connections"), { action: "connect", config });
    const main = data.sources[0].data.usage.find((r) => r.project === "atlas");
    const rule = {
      id: crypto.randomUUID(),
      origin: config.id,
      label: config.label,
      field: "folder",
      match: "atlas",
      project: "Aurora",
    };
    await post(ep("planner"), {
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      change: { action: "rules", data: rule },
    });
    await visit("/#usage/project%3AAurora");
    const record = p.locator("button.st-ledger").filter({ hasText: "Workshop" });
    await expect(record).toHaveCount(1);
    await expect(p.locator("button.st-ledger").filter({ hasText: "Independent" })).toHaveCount(0);
    await record.click();
    const dialog = p.getByRole("dialog");
    await button("View tokens by day").press("Enter");
    await expect(dialog).toContainText("one-time scan");
    assert.equal(requests.length, 0);
    await button("Read counters once").press("Enter");
    await expect(dialog).toContainText("Across midnight");
    const lastRead = Date.now();
    assert.equal(requests.length, 1);
    await expect(dialog).toContainText("2,600 of 3,050 tokens dated");
    assert.deepEqual(
      await dialog.locator(".usage-counter-day time").evaluateAll((els) => els.map((e) => e.dateTime)),
      ["2026-03-28", "2026-03-29"],
    );
    assert.deepEqual((await get(ep("connections"))).sources[0].data.usage, data.sources[0].data.usage);
    assert.equal(requests[0].id, main.id);
    assert.equal(requests[0].project, "Aurora");
    assert.equal(requests[0].zone, "Europe/Amsterdam");
    for (const hidden of [session, path, "PRIVATE-TEXT"]) {
      assert(!JSON.stringify(requests).includes(hidden));
      assert(!(await dialog.innerText()).includes(hidden));
    }
    for (const amount of ["+750", "+1,850", "Opening balance · undated", "3,050"])
      await expect(dialog).toContainText(amount);
    await dialog
      .getByText("Across midnight · unallocated")
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot("session");
    assert.deepEqual(await check(p), []);
    await p.setViewportSize({ width: 360, height: 780 });
    await dialog
      .getByText("tokens dated", { exact: false })
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await shot("phone");
    assert.deepEqual(await check(p), []);
    await button("Hide daily tokens").click();
    await expect(dialog).not.toContainText("Across midnight");
    await p.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await record.click();
    await expect(dialog).not.toContainText("Across midnight");
    assert.equal(requests.length, 1);
    // A response arriving after dismissal must not re-open the disclosure.
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    await p.route("**/codex-counter-dates/**", async (route) => {
      await gate;
      await route.fulfill({
        json: {
          first: "2026-03-28",
          last: "2026-03-29",
          days: [["2026-03-29", 1800]],
          across: 1200,
          opening: 50,
          total: 3050,
          tail: false,
        },
      });
    });
    await button("View tokens by day").click();
    await button("Read counters once").click();
    await expect(dialog).toContainText("Checking local counters");
    await button("Hide daily tokens").click();
    const finished = p.waitForResponse((r) => r.url().includes("/codex-counter-dates/"));
    release();
    await finished;
    await button("View tokens by day").click();
    await expect(dialog).not.toContainText("Across midnight");
    await expect(button("Read counters once")).toBeEnabled();
    await p.unroute("**/codex-counter-dates/**");
    const edited = await post(ep("connections"), { action: "edit", config: { ...config, enabled: false } });
    assert.equal(edited.sources[0].data, null);
    // Another tab paused this source while the record was still open.
    // Wait out the one-shot read cooldown. A stale approval must trigger a
    // source recheck in the existing tab without a reload or a second scan.
    await p.waitForTimeout(Math.max(0, 1600 - (Date.now() - lastRead)));
    const stale = p.waitForResponse((r) => r.url().includes("/codex-counter-dates/"));
    await button("Read counters once").click();
    assert.equal((await stale).status(), 409);
    await expect(button("Read counters once")).toHaveCount(0);
    await expect(dialog).not.toContainText("Across midnight");
    await p.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(record).toHaveCount(0);
    await p.reload();
    await expect(p.locator("#atlas-launch")).toBeHidden();
    await expect(record).toHaveCount(0);
    await expect(button("View tokens by day")).toHaveCount(0);
    assert.equal(requests.length, 3);
    assert.equal((await get(ep("planner"))).revision, 1);
    console.log(
      "One-time counter dates, project scope, keyboard, mobile, dismissal, late replies, disabled source and axe passed.",
    );
  },
  { env: { ATLAS_USER_HOME: home }, touch: true },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
