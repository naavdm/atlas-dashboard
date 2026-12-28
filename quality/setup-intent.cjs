const { run, expect, assert, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const phone = { empty: true, touch: true, viewport: { width: 390, height: 844 }, motion: "no-preference" };
const find = (p, name) => p.getByRole("button", { name });
const wiz = (p) => p.locator(".az-wizard");
const act = (p, name) => p.getByRole("button", { name, exact: true });
const proposal = (tasks) => JSON.stringify({ version: 1, aims: ["build"], create: { tasks } });
const title = "Review launch assets";
const omitted = "Unselected private task";
const audit = {};
async function inspect(p, shot, name) {
  await p.evaluate(() => document.fonts.ready);
  await shot(name);
  audit[name] = await check(p);
  assert.deepEqual(
    audit[name].filter((v) => ["serious", "critical"].includes(v.impact)),
    [],
  );
  assert(
    await wiz(p).evaluate((el) =>
      [el.closest("dialog"), el.querySelector(".az-stage")].every(
        (box) => box.scrollWidth <= box.clientWidth + 1,
      ),
    ),
  );
  save("audit.json", audit);
}
async function manual({ p, visit, button, shot, get, restart, ready }) {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const reads = [];
  p.on("request", (r) => {
    if (/\/(?:claude-)?quota\//.test(r.url())) reads.push(r.url());
  });
  const start = Date.now();
  await visit();
  await find(p, /Guide me/).tap();
  await find(p, /Track AI usage/).tap();
  await button("Continue").tap();
  await find(p, /By hand/).tap();
  await button("Review Home").tap();
  const panel = wiz(p),
    map = panel.locator(".az-map");
  await expect(map).not.toContainText("AI quota");
  await expect(panel).toContainText("immediately");
  await expect(button("Manual allowance")).toBeInViewport({ ratio: 0.95 });
  await button("Manual allowance").tap();
  const allowance = p.getByRole("dialog", { name: "Add manual allowance" });
  await allowance.getByLabel("Plan or provider").fill("Test plan");
  await allowance.getByLabel("Remaining (%)").fill("78");
  await button("Save reading").tap();
  await expect(button("Manual allowance")).toBeFocused();
  await expect(map).toContainText("AI quota");
  await button("Log usage").tap();
  const usage = p.getByRole("dialog", { name: "Log usage" });
  await usage.getByLabel("Provider", { exact: true }).fill("Manual tracker");
  await usage.getByLabel("Input", { exact: true }).fill("5210");
  await button("Save entry").tap();
  await expect(button("Log usage")).toBeFocused();
  await expect(button("Log usage")).toBeInViewport({ ratio: 0.95 });
  await expect(map).toContainText("AI Usage");
  const elapsed = Date.now() - start;
  await inspect(p, shot, "review-manual");
  await button("Live preview").tap();
  await expect(p.locator('.az-grid [data-widget="quota"]')).toContainText("78%");
  await button("Back to review").tap();
  await button("Apply changes").tap();
  await expect(button("Open Home")).toBeVisible();
  await inspect(p, shot, "usage-ready");
  await find(p, /Open AI Usage/).tap();
  await expect(p).toHaveURL(/#usage$/);
  await expect(button("Log usage")).toBeVisible();
  const id = (await get("/api/companies"))[0].id;
  const path = (kind) => "/api/workspace/atlas/owner/" + kind + "/" + id;
  const data = await get(path("planner"));
  assert.equal(data.usage.length, 1);
  assert.equal(data.allowances.length, 1);
  assert.equal(data.usage[0].data.input, 5210);
  assert.deepEqual((await get(path("connections"))).sources, []);
  await restart();
  await visit("/#home");
  await ready();
  await expect(p.locator('[data-widget="quota"]')).toContainText("78%");
  await expect(p.locator('[data-widget="usage"]')).toBeVisible();
  await expect(p.locator('[data-widget="usage"]')).toContainText("Manual tracker");
  await expect(p.locator('[data-widget="quota"]')).toBeInViewport({ ratio: 0.95 });
  await shot("home-manual");
  assert.deepEqual(reads, []);
  save("manual.json", { automated: true, reviewWithBothReadingsMs: elapsed });
}
// Simulated Codex capability. No local executable, account or provider call.
async function quota({ p, visit, button, shot, get }) {
  let stage = "start";
  const requests = [];
  await p.route("**/api/companies", async (r) => {
    const response = await r.fetch(),
      json = await response.json();
    if (json.length) json[0].quotaSources.codex = true;
    await r.fulfill({ response, json });
  });
  await p.route("**/api/workspace/atlas/owner/quota/**", async (r) => {
    requests.push(stage);
    await r.fulfill({
      json: {
        status: "ready",
        at: Date.now(),
        windows: [{ minutes: 10080, reset: Date.now() + 3600000, used: 26 }],
      },
    });
  });
  await visit();
  await find(p, /Guide me/).click();
  await find(p, /Track AI usage/).click();
  await button("Continue").click();
  await button("Continue").click();
  await button("Codex").click();
  await button("Quota setup").click();
  await expect(button("Check Codex limits")).toBeEnabled();
  assert.deepEqual(requests, []);
  stage = "explicit";
  await button("Check Codex limits").click();
  await expect(p.getByRole("dialog", { name: "AI quota setup" })).toContainText("74% remaining");
  await button("Back to setup").click();
  await expect(button("Quota setup")).toBeFocused();
  stage = "preview";
  await button("Review Home").click();
  await expect(wiz(p).locator(".az-map")).toContainText("AI quota");
  await p.clock.setFixedTime(new Date(Date.now() + 65000));
  await button("Live preview").click();
  await expect(p.locator('.az-grid [data-widget="quota"]')).toContainText("74%");
  await shot("quota-preview");
  await button("Back to review").click();
  assert.deepEqual(requests, ["explicit"]);
  save("quota-before-apply.json", requests);
  stage = "applied";
  await button("Apply changes").click();
  await button("Open Home").click();
  await expect(p.locator('[data-widget="quota"]')).toContainText("74%");
  await expect.poll(() => requests.length).toBeGreaterThanOrEqual(2);

  console.log("Requests through Apply", requests);
  save("quota.json", requests);
  assert.deepEqual(requests, ["explicit", "applied"]);
}

async function tools({ p, button, visit, get, shot, restart }) {
  await p.addInitScript({ path: require.resolve("axe-core") });
  await visit();
  await find(p, /Guide me/).click();
  await button("Skip this step").click();
  await expect(button("Continue")).toBeVisible();
  await find(p, /From my tools/).click();
  await button("Continue").click();
  await button("Codex").click();
  const address = p.url();
  await button("Quota setup").click();
  await button("Back to setup").click();
  await expect(button("Quota setup")).toBeFocused();
  assert.equal(p.url(), address);
  await button("Back").click();
  await button("Back").click();
  await find(p, /Plan my day Tasks/).click();
  await button("Continue").click();
  await button("Continue").click();
  await expect(button("Codex")).toHaveAttribute("aria-pressed", "true");
  await button("Codex").click();
  await button("Todoist").click();
  await expect(button("Finish later")).toContainText("Resume in Settings");
  await button("Finish later").click();
  await expect(wiz(p)).toHaveCount(0);
  await restart();
  await visit("/#settings");
  await button("Resume setup").click();
  await expect(button("Todoist")).toHaveAttribute("aria-pressed", "true");
  await button("Review Home").click();
  await expect(wiz(p).locator(".az-source")).toHaveCount(1);
  await expect(wiz(p).locator(".az-source")).toContainText("Todoist");
  await p.getByRole("checkbox", { name: /Remember unconnected/ }).check();
  await inspect(p, shot, "retained-tools");
  await button("Apply changes").click();
  await button("Open Home").click();
  await visit("/#integrations");
  await expect(button("Set up Todoist")).toHaveCount(1);
  await expect(p.locator(".az-pending-items > div")).toHaveCount(1);
  const id = (await get("/api/companies"))[0].id;
  assert.deepEqual((await get("/api/workspace/atlas/owner/connections/" + id)).sources, []);
}
async function retry({ p, visit, button, get, shot, restart, ep, url }) {
  await p.addInitScript({ path: require.resolve("axe-core") });
  await visit("/#settings");
  await button("Configure with AI").click();
  const text = proposal([{ title, today: true }, { title: omitted }]);
  const input = p.locator("#az-proposal");
  await input.fill(text);
  await button("Review plan").click();
  const second = p.getByRole("checkbox", { name: new RegExp(omitted) });
  await second.uncheck();
  await button("Back").click();
  const file = async (buffer, pattern) => {
    await p
      .locator('.az-upload input[type="file"]')
      .setInputFiles({ name: "setup.json", mimeType: "application/json", buffer });
    await expect(wiz(p).getByRole("alert")).toContainText(pattern);
    await expect(input).toHaveValue(text);
  };
  await file(Buffer.alloc(24577), /24 KB/);
  await file(Buffer.from([0xaf, 0xff]), /UTF-8/);
  await file(Buffer.from('{"version":99}'), /Check version/);
  await button("Review plan").click();
  await expect(second).not.toBeChecked();
  await p.getByLabel("Layout change").selectOption("keep");
  const ids = [];
  await p.route("**/apply-setup/*", async (route) => {
    ids.push(route.request().postDataJSON().requestId);
    if (ids.length > 1) return route.continue();
    await route.fetch();
    await route.abort("failed");
  });
  const titles = async () => (await get(ep("todos"))).items.map((t) => t.title);
  await button("Apply changes").click();
  await expect(wiz(p)).toContainText("confirm the update");
  assert.deepEqual(await titles(), [title]);
  await button("Finish later").click();
  await button("Save draft and close").click();
  assert(!(await p.evaluate(() => JSON.stringify(localStorage))).includes(omitted));
  await restart();
  await visit("/#settings");
  await button("Resume setup").click();
  await expect(p.getByLabel("Layout change")).toHaveValue("keep");
  // The original request reached Atlas. Changing it after a lost reply must
  // not grant another write, even across a second save and resume.
  const freshTitle = "Follow up with Studio";
  await button("Back").click();
  await input.fill(proposal([{ title, today: true }, { title: freshTitle }]));
  await button("Review plan").click();
  await button("Apply changes").click();
  await expect(wiz(p)).toContainText("already saved a different set");
  await button("Finish later").click();
  await button("Save draft and close").click();
  await visit("/#settings");
  await button("Resume setup").click();
  await p.getByRole("checkbox", { name: new RegExp(freshTitle) }).uncheck();
  const other = await p.context().newPage();
  try {
    await other.goto(url + "/#settings");
    await act(other, "Resume setup").click();
    await expect(act(other, "Apply changes")).toBeEnabled();
    await button("Apply changes").click();
    await expect(button("Open Home")).toBeVisible();
    assert.equal(ids.length, 3);
    assert.equal(new Set(ids).size, 1);
    assert.deepEqual(await titles(), [title]);
    await other.bringToFront();
    await act(other, "Apply changes").click();
    await expect(wiz(other)).toContainText("another window");
    assert.deepEqual(await titles(), [title]);
  } finally {
    await other.close();
  }
}
(async () => {
  await run(manual, phone);
  await run(quota, { empty: true });
  await run(tools, phone);
  await run(retry);
  console.log(
    "Account-free AI tracking, tool handoffs, rejected imports, saved retry after disconnect and stale drafts passed.",
  );
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
