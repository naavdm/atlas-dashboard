const { run, assert, expect } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID } = require("node:crypto");

run(async ({ p, url, button, label, visit, shot, get, ep, ready, restart }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const writes = [];
  p.on("request", (r) => {
    if (r.method() === "POST" && /\/recovery\//.test(r.url())) writes.push(r.postDataJSON());
  });
  await visit("/");
  await p.locator(".wu-panel textarea").fill("Keep my note");
  await visit("/#personal");
  const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  await button("Import CSV").click();
  await label("Daily CSV").setInputFiles({
    name: "local.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("date,sleepMinutes\n" + day + ",460"),
  });
  await button("Merge into manual log").click();
  await button("Show manual readings on Twin").click();
  await p.getByText("Manual readings", { exact: true }).waitFor();
  await visit("/#settings/backups");
  const dialog = p.getByRole("dialog");
  for (const name of ["Laptop", "Monitor", "Tablet", "No readings"]) {
    await button("Back up here").click();
    await label("Backup name").fill(name);
    if (name !== "No readings") await dialog.getByRole("checkbox").check();
    await button("Create recovery point").click();
    await expect(dialog).toHaveCount(0);
  }
  assert.equal(writes.length, 4);
  assert(!JSON.stringify(writes).includes("sleepMinutes"));
  const { points } = await get(ep("recovery"));
  const ids = Object.fromEntries(points.map((pt) => [pt.label, pt.id]));
  const unrelated = randomUUID();
  const snapshots = async (copy = false) =>
    p.evaluate(
      async ([keys, other, copy]) =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open("atlas-device-recovery", 1);
          req.onerror = reject;
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction("points", copy ? "readwrite" : "readonly");
            const store = tx.objectStore("points"),
              result = {};
            for (const [name, id] of Object.entries(keys)) {
              const read = store.get(id);
              read.onsuccess = () => {
                result[name] = read.result;
                if (copy && name === "Laptop") store.put(read.result, other);
              };
            }
            tx.oncomplete = () => {
              db.close();
              resolve(result);
            };
            tx.onabort = reject;
          };
        }),
      [copy ? ids : { ...ids, other: unrelated }, unrelated, copy],
    );
  await snapshots(true);
  const original = await snapshots();
  assert.equal(original.Laptop.twin.data.rows.sleepMinutes.value, 460);
  const peer = await p.context().newPage();
  await peer.goto(url + "/#settings/backups");
  await peer
    .locator(".st-points .st-row")
    .filter({ hasText: "Laptop" })
    .getByRole("button", { name: "Restore", exact: true })
    .click();
  const consent = peer.getByLabel("Import personal readings and history on this device");
  const confirm = peer.getByLabel("I’m ready to switch workspaces");
  await consent.check();
  await confirm.check();
  const manage = button("Manage saved readings");
  await p.setViewportSize({ width: 360, height: 720 });
  await manage.click();
  const list = dialog.getByRole("combobox", { name: "Remove readings from" });
  await expect(list.locator("option")).toHaveCount(5);
  await list.selectOption(ids.Laptop);
  await expect(button("Remove readings")).toBeDisabled();
  await button("Done").click();
  assert.deepEqual(await snapshots(), original);
  await manage.click();
  await list.selectOption("all");
  const approve = label("Remove only these saved readings");
  await approve.check();
  await list.selectOption(ids.Laptop);
  await expect(approve).not.toBeChecked();
  await shot("review");
  assert.deepEqual(await check(p), []);
  await approve.check();
  await button("Remove readings").click();
  await expect(dialog).toContainText("Readings removed from 1 recovery point");
  await expect(confirm).not.toBeChecked();
  await expect(consent).toHaveCount(0);
  await expect(peer.getByText(/device copy changed/i)).toBeVisible();
  await peer.close();
  const filtered = await snapshots();
  for (const key of ["Tablet", "Monitor", "No readings", "other"])
    assert.deepEqual(filtered[key], original[key]);
  assert.equal(filtered.Laptop.twin.data, undefined);
  assert.equal(filtered.Laptop.note, "Keep my note");
  assert.deepEqual(filtered.Laptop.prefs, original.Laptop.prefs);
  await list.selectOption("all");
  await approve.check();
  await button("Remove readings").click();
  await expect(dialog).toContainText("Readings removed from 2 recovery points");
  await button("Done").click();
  assert.equal(writes.length, 4);
  assert.deepEqual((await get(ep("recovery"))).points, points);
  await restart();
  await p.reload();
  await ready();
  await manage.click();
  await expect(dialog).toContainText("No saved readings found");
  const after = await snapshots();
  for (const key of ["Laptop", "Tablet", "Monitor"]) {
    assert.equal(after[key].note, "Keep my note");
    assert.deepEqual(after[key].prefs, original[key].prefs);
    const { history, manualLog, data, useManual, trend, ...display } = original[key].twin;
    assert.deepEqual(after[key].twin, display);
  }
  assert.deepEqual(after.other, original.other);
  await button("Done").click();
  await visit("/");
  await expect(p.locator(".tw")).toContainText("7h 40m");
  console.log(
    "Explicit device-only removal kept other families, live readings, preferences, Quick note and workspace copies. A second tab dropped its stale restore consent.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
