const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");

// Synthetic phone totals and a sandboxed browser file. No Health Connect
// account, device, operating-system picker, or host filesystem grant.
const chromium = (process.env.ATLAS_QA_BROWSER || "chromium") === "chromium";
function report(hour, steps, partial = false) {
  const day = "2024-03-31";
  return {
    atlasHealth: { version: 1, through: day + "T" + hour + ":00:00+02:00", partial },
    readings: [
      { metric: "steps", calendarDate: day, value: steps },
      { metric: "sleepMinutes", calendarDate: day, value: 420 },
      { metric: "restingHeartRate", calendarDate: day, value: 54 },
    ],
  };
}
const file = (data) => ({
  name: "atlas-health.json",
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(data)),
});
run(async ({ p, visit, button, shot, get, ep, ready, companyId }) => {
  const leaks = [];
  p.on("request", (request) => {
    if (/2024-03-31T1[67]:00:00|"value":(4141|7102)/.test(request.url() + (request.postData() || "")))
      leaks.push(request.method());
  });
  if (chromium) {
    await p.addInitScript({ path: require.resolve("axe-core") });
    await p.addInitScript(() => {
      Object.defineProperty(window, "showOpenFilePicker", { configurable: true, value: async () => {
        const root = await navigator.storage.getDirectory();
        return [await root.getFileHandle("atlas-health.json")];
      }});
    });
  }
  const swap = (data) => p.evaluate(async (doc) => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle("atlas-health.json", { create: true });
    const output = await handle.createWritable();
    await output.write(JSON.stringify(doc));
    await output.close();
  }, data);
  const local = () => p.evaluate((id) => new Promise((resolve, reject) => {
    const request = indexedDB.open("atlas-twin", 1);
    request.onerror = () => reject(new Error("Missing test storage"));
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction("workspaces").objectStore("workspaces").get(id);
      read.onsuccess = () => {
        const { rows, capture } = read.result.data;
        db.close();
        resolve({ rows, capture });
      };
    };
  }), companyId);
  const dialog = p.getByRole("dialog", { name: "Digital Twin settings" });
  const input = dialog.locator(".ws input[type=file]");
  const close = async () => {
    await button("Close settings").click();
    await dialog.waitFor({ state: "hidden" });
  };
  await visit("/#personal");
  await button("Manage wearables").click();
  await button("Health Connect").click();
  const bad = report("06", -7);
  await input.setInputFiles(file(bad));
  await expect(dialog.getByRole("alert")).toContainText("Incomplete Atlas Health");
  const valid = report("16", 4141, true);
  if (chromium) {
    await swap(valid);
    await button("Link a file").click();
  } else {
    await input.setInputFiles(file(valid));
  }
  await expect(dialog.locator(".ws")).toContainText("through 2024-03-31 16:00 UTC+02:00");
  await expect(dialog.locator(".ws")).toContainText("Some totals were unavailable");
  await expect(dialog.getByLabel("Save only selected metrics")).toBeChecked();
  await dialog.locator(".ws-readings button").filter({ hasText: "Resting heart rate" }).click();
  assert.ok(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  if (chromium) assert.deepEqual((await check(p)).filter(v => ["serious", "critical"].includes(v.impact)), []);
  await shot("review");
  await button("Save to Home").click();
  await dialog.waitFor({ state: "hidden" });
  await p.reload();
  await ready();
  const stored = await local();
  assert.deepEqual(Object.keys(stored.rows).sort(), ["sleepMinutes", "steps"]);
  assert.equal(stored.rows.steps.value, 4141);
  assert.equal(stored.rows.steps.at, undefined);
  assert.equal(stored.capture.partial, true);
  await button("Manage wearables").click();
  await expect(dialog.locator(".ws")).toContainText("preceding 24 hours");
  if (chromium) {
    await swap(report("07", 54));
    await button("Refresh file").click();
    await expect(dialog.getByRole("alert")).toContainText("older phone export");
    assert.deepEqual(await local(), stored);
    await swap(report("17", 7102));
    await button("Refresh file").click();
    await expect(dialog.locator(".ws")).toContainText("through 2024-03-31 17:00 UTC+02:00");
    const updated = await local();
    assert.equal(updated.rows.steps.value, 7102);
    assert.equal(updated.rows.restingHeartRate, undefined);
    assert.equal(updated.capture.partial, false);
  }
  await button("Health Connect").click();
  await input.setInputFiles(file(report("06", 11)));
  await expect(dialog.getByRole("alert")).toContainText("older than your saved totals");
  await close();
  assert.equal((await local()).rows.steps.value, chromium ? 7102 : 4141);
  await visit("/");
  await button("Reading times").click();
  await expect(dialog).toContainText("Health Connect totals through");
  await close();
  assert.doesNotMatch(JSON.stringify(await get(ep("portable"))), /2024-03-31T1[67]:00:00\+02:00|"value":(4141|7102)/);
  assert.deepEqual(leaks, []);
  console.log("Health Connect review, redaction, retained totals, phone cutoff and recovery passed.");
}, { viewport: { width: 390, height: 844 }, timezoneId: "America/Los_Angeles" }).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
