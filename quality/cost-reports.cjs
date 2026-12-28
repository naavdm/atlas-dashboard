const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { readFile } = require("node:fs/promises");

const day = 86400000;
const start = Math.floor(Date.now() / day) * day - 7 * day;
const sourceId = "proj_PRIVATE_TEST_ID";
const iso = (i) => new Date(start + i * day).toISOString();
const response = (data, extra = {}) => ({ data, has_more: false, next_page: null, ...extra });
const line = (model, category, value) => ({
  object: "organization.costs.result",
  amount: { value, currency: "usd" },
  model,
  line_item: category,
  project_id: sourceId,
});
const bucket = (i, results) => ({
  object: "bucket",
  start_time: (start + i * day) / 1000,
  end_time: (start + (i + 1) * day) / 1000,
  results,
});
const example = (amount = 0.75) =>
  response(
    [
      bucket(0, [line("Model A", "Input", 2.5), line("Model B", "Cached input", amount)]),
      bucket(1, [line("Model A", "Input", 1.2), line("Model B", "Output", 2.05)]),
    ],
    { object: "page" },
  );
const claude = response(
  [
    {
      starting_at: iso(0),
      ending_at: iso(1),
      group: { model: "Test model", cost_type: "tokens", token_type: "input" },
      cost: { amount: "100.12345", currency: "USD", list_amount: "18762.00", requests: null },
    },
  ],
  { data_refreshed_at: iso(0.5) },
);

run(async ({ p, visit, button, label, shot, ep, get, ready, url, restart, companyId }) => {
  const original = await get(ep("planner"));
  const traffic = [];
  p.on("request", (r) => {
    if (
      (!r.url().startsWith(url + "/") && !r.url().startsWith("blob:") && !r.url().startsWith("data:")) ||
      (r.url() + r.postData()).includes(sourceId)
    )
      traffic.push(r.method());
  });
  await p.addInitScript({ path: require.resolve("axe-core") });
  const modal = p.getByRole("dialog", { name: "Organization costs" });
  const open = async (page = p) => {
    await page.locator(".usage-tools > summary").click();
    await page.getByRole("button", { name: "Cost reports", exact: true }).click();
    await expect(page.getByRole("button", { name: "Choose cost JSON" })).toBeEnabled();
  };
  const upload = (data) =>
    label("Organization cost JSON").setInputFiles({
      name: "private.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
  const buttonBack = () => button("All reports").click();
  const saved = p.locator(".cost-saved");
  const cache = async (replacement) =>
    p.evaluate(
      ({ id, replacement }) =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open("atlas-organization-costs");
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction("workspaces", "readwrite");
            const table = tx.objectStore("workspaces");
            if (replacement) table.put(replacement, id);
            const value = table.get(id);
            tx.oncomplete = () => {
              db.close();
              resolve(value.result);
            };
            tx.onabort = () => reject(tx.error);
          };
        }),
      { id: companyId, replacement },
    );
  const save = () => button("Save on this device").click();
  const axe = async () =>
    assert.deepEqual(
      (await check(p)).filter((v) => ["serious", "critical"].includes(v.impact)),
      [],
    );
  await visit("/#usage");
  await open();
  await expect(saved).toHaveCount(0);
  await shot("start");
  await modal.getByText("How to get a report").click();
  await modal.getByRole("combobox", { name: "Report API", exact: true }).selectOption("analytics");
  await label("Group by model").check();
  await expect(modal.getByRole("textbox", { name: "Request for your admin" })).toHaveValue(
    /^GET \/v1\/organizations\/analytics\/cost\?/,
  );
  await expect(modal.getByRole("textbox", { name: "Request for your admin" })).toHaveValue(
    /group_by%5B%5D=model/,
  );
  await axe();
  await shot("guide");
  await modal.getByText("How to get a report").click();
  await upload({ ...example(), has_more: true, next_page: "private-cursor" });
  await expect(modal.getByRole("alert")).toContainText("More pages");
  await expect(modal).not.toContainText("private-cursor");
  await upload(example());
  await expect(modal.locator(".cost-hero")).toContainText("USD 6.50");
  await expect(modal).not.toContainText(sourceId);
  assert.equal(await cache(), undefined);
  await modal.getByRole("combobox", { name: "Break down by", exact: true }).selectOption("model");
  await expect(modal.locator(".cost-row").first()).toContainText("USD 3.70");
  await modal.getByRole("combobox", { name: "Period (UTC)", exact: true }).selectOption(String(start));
  await expect(modal).toContainText("Selected subtotal · USD 3.25");
  await modal.getByRole("combobox", { name: "Period (UTC)", exact: true }).selectOption("");
  await axe();
  await shot("breakdown");
  for (const width of [320, 390, 768, 1440]) {
    await p.setViewportSize({ width, height: 800 });
    await expect.poll(() => modal.evaluate((d) => d.scrollWidth <= d.clientWidth + 1)).toBe(true);
    if (width === 390) await shot("phone");
  }
  await save();
  await expect(saved).toHaveCount(1);
  await upload(example());
  await expect(modal).toContainText("Already saved");
  await expect(button("Save on this device")).toHaveCount(0);
  await buttonBack();
  await upload(claude);
  await expect(modal.locator(".cost-hero")).toContainText("USD 1.0012345");
  await expect(modal).toContainText("Partial period");
  await save();
  await expect(saved).toHaveCount(2);
  assert.doesNotMatch(JSON.stringify(await cache()), /private|proj_|project_id|workspace_id|list_amount/i);
  await shot("saved");
  await restart();
  await p.reload();
  await ready();
  await open();
  await expect(saved).toHaveCount(2);
  await saved.filter({ hasText: "OpenAI" }).click();
  const [file] = await Promise.all([p.waitForEvent("download"), button("Export summary").click()]);
  const json = await readFile(await file.path(), "utf8");
  assert.doesNotMatch(json, /private|proj_|project_id|workspace_id|list_amount/i);
  const portable = JSON.parse(json);
  assert.equal(portable.format, "atlas.costs");
  await button("Remove report").click();
  await button("Cancel").click();
  await buttonBack();
  await expect(saved).toHaveCount(2);
  await upload(example(1.75));
  await button("Replace saved period").click();
  await button("Confirm replacement").click();
  await expect(saved.filter({ hasText: "OpenAI" })).toContainText("USD 7.50");
  const overlapping = example();
  overlapping.data.push(bucket(2, [line("Example", "Output", 3)]));
  await upload(overlapping);
  await expect(modal).toContainText("Overlapping period");
  await expect(button("Replace saved period")).toHaveCount(0);
  await buttonBack();
  await upload({ hello: "private" });
  await expect(modal.getByRole("alert")).toBeVisible();
  await expect(saved).toHaveCount(2);
  await saved.filter({ hasText: "OpenAI" }).click();
  await button("Remove report").click();
  await button("Remove summary").click();
  await expect(saved).toHaveCount(1);
  await upload(portable);
  await expect(modal.locator(".cost-hero")).toContainText("Atlas summary");
  await save();
  await expect(saved).toHaveCount(2);
  // A saved view must not outlive a replacement, a removal or its pending confirmation.
  const second = await p.context().newPage();
  await second.goto(url + "/#usage");
  await open(second);
  const otherList = second.locator(".cost-saved");
  const other = (name) => second.getByRole("button", { name, exact: true });
  const clear = async () => {
    await button("Clear saved reports").click();
    await button("Clear reports").click();
    await expect(saved).toHaveCount(0);
    assert.deepEqual((await cache()).entries, []);
  };
  const blockStorage = () =>
    p.evaluate(() => {
      const original = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (name, ...args) {
        if (name === "atlas-organization-costs") throw Error("Storage blocked");
        return original.call(this, name, ...args);
      };
    });
  await expect(otherList).toHaveCount(2);
  await otherList.filter({ hasText: "OpenAI" }).click();
  await other("Remove report").click();
  await expect(other("Remove summary")).toBeVisible();
  await upload(example(1.75));
  await button("Replace saved period").click();
  await button("Confirm replacement").click();
  await expect(otherList.filter({ hasText: "OpenAI" })).toContainText("USD 7.50");
  await expect(other("Remove summary")).toHaveCount(0);
  await otherList.filter({ hasText: "OpenAI" }).click();
  await clear();
  await expect(other("Export summary")).toHaveCount(0);
  await expect(second.locator(".cost-hero")).toHaveCount(0);
  await expect(otherList).toHaveCount(0);

  // An explicit choice of the same file is an independent unsaved review.
  await upload(example());
  await save();
  await expect(otherList).toHaveCount(1);
  await second.getByLabel("Organization cost JSON").setInputFiles({
    name: "same.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(example())),
  });
  await expect(second.getByText("Already saved")).toBeVisible();
  await clear();
  await expect(other("Save on this device")).toBeEnabled();
  await expect(second.getByText("Review · Unsaved")).toBeVisible();
  const [picked] = await Promise.all([second.waitForEvent("download"), other("Export summary").click()]);
  const pickedSummary = JSON.parse(await readFile(await picked.path(), "utf8"));
  assert.deepEqual(pickedSummary.periods, portable.periods);
  assert.notEqual(pickedSummary.readAt, portable.readAt);
  await second.close();

  // A missed message must not allow stale writes or exports. Simulate a
  // committed write directly in this disposable browser's local fixture.
  await upload(example());
  await save();
  await expect(saved).toHaveCount(1);
  await button("Clear saved reports").click();
  await cache({ ...(await cache()), revision: crypto.randomUUID() });
  await button("Clear reports").click();
  await expect(modal.getByRole("alert")).toContainText("Another tab");
  await button("Reload saved list").click();
  await saved.click();
  const unexpected = [];
  const downloaded = () => unexpected.push(true);
  p.on("download", downloaded);
  await cache({ ...(await cache()), revision: crypto.randomUUID() });
  await button("Export summary").click();
  await expect(modal.getByRole("alert")).toContainText("No file was exported");
  assert.deepEqual(unexpected, []);
  p.off("download", downloaded);
  // The chosen entry was unchanged. Retrying against the reviewed revision
  // now succeeds without leaving a stale error on the screen.
  await Promise.all([p.waitForEvent("download"), button("Export summary").click()]);
  await expect(modal.getByRole("alert")).toHaveCount(0);
  p.on("download", downloaded);
  await cache({ ...(await cache()), revision: crypto.randomUUID(), entries: [] });
  await button("Export summary").click();
  await expect(modal.locator(".cost-hero")).toHaveCount(0);
  await expect(button("Export summary")).toHaveCount(0);
  assert.deepEqual(unexpected, []);
  p.off("download", downloaded);

  // A browser that denies BroadcastChannel still rechecks on return.
  await upload(example());
  await save();
  await expect(saved).toHaveCount(1);
  const restricted = await p.context().newPage();
  await restricted.addInitScript(() => {
    const Original = window.BroadcastChannel;
    window.BroadcastChannel = class extends Original {
      constructor(name) {
        if (name.startsWith("atlas-organization-costs:")) throw Error("Channel unavailable");
        super(name);
      }
    };
  });
  await restricted.goto(url + "/#usage");
  await open(restricted);
  await restricted.locator(".cost-saved").click();
  await clear();
  await restricted.bringToFront();
  await restricted.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(restricted.locator(".cost-hero")).toHaveCount(0);
  await expect(restricted.locator(".cost-saved")).toHaveCount(0);
  await restricted.close();
  // Storage access can change between opening and exporting an existing report.
  await upload(example());
  await save();
  await saved.click();
  p.on("download", downloaded);
  await blockStorage();
  await button("Export summary").click();
  await expect(modal.getByRole("alert")).toContainText("Storage is unavailable");
  await expect(modal.locator(".cost-hero")).toHaveCount(0);
  assert.deepEqual(unexpected, []);
  p.off("download", downloaded);
  await upload(example());
  await expect(button("Save on this device")).toHaveCount(0);
  await Promise.all([p.waitForEvent("download"), button("Export summary").click()]);
  await p.reload();
  await ready();
  await open();
  await expect(saved).toHaveCount(1);
  await clear();
  await p.context().setOffline(true);
  await upload(example());
  await expect(modal.locator(".cost-hero")).toContainText("USD 6.50");
  await p.context().setOffline(false);
  await buttonBack();
  await p.keyboard.press("Escape");
  // Neither an unknown future format nor a locked storage implementation
  // may cause data loss. File review remains available locally.
  const future = { version: 3, protected: true };
  await cache(future);
  await open();
  await expect(modal.getByRole("alert")).toContainText("compatible Atlas version");
  await upload(example());
  await expect(button("Save on this device")).toHaveCount(0);
  await expect(button("Export summary")).toBeEnabled();
  assert.deepEqual(await cache(), future);
  await p.keyboard.press("Escape");
  await blockStorage();
  await open();
  await expect(modal.getByRole("alert")).toContainText("Storage is unavailable");
  await upload(claude);
  await expect(button("Save on this device")).toHaveCount(0);
  await p.keyboard.press("Escape");
  // Mimic the private preview flag without connecting to a deployed preview.
  const companies = await get("/api/companies");
  await p.route("**/api/companies", (r) =>
    r.fulfill({ json: companies.map((c) => ({ ...c, preview: true })) }),
  );
  await p.reload();
  await ready();
  await open();
  await expect(modal).toContainText("Saving is turned off");
  await expect(modal.getByRole("alert")).toHaveCount(0);
  await upload(example());
  await expect(modal.locator(".cost-hero")).toContainText("USD 6.50");
  await expect(button("Save on this device")).toHaveCount(0);
  assert.deepEqual(await cache(), future);
  assert.deepEqual((await get(ep("planner"))).usage, original.usage);
  assert.deepEqual(traffic, []);
  console.log(
    "Local cost review, exact units, duplicate & overlap, retention, restart, export, recovery, concurrent edits, offline, 320–1440px and axe passed",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
