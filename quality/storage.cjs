const { run, assert, expect } = require("./harness.cjs");
run(async ({ companyId, p, get, ep, visit, button, label, ready, shot, restart }) => {
  const seed = async (id) =>
    p.evaluate((id) => {
      localStorage.setItem("atlas.note:atlas.home.layout.v1:" + id, "Fixture");
      localStorage.setItem("atlas.quota.v1:" + id, "[]");
      localStorage.setItem("atlas.claude.v1:" + id, "[]");
    }, id);
  const read = async (id) =>
    p.evaluate(
      (id) => [
        localStorage.getItem("atlas.note:atlas.home.layout.v1:" + id),
        localStorage.getItem("atlas.quota.v1:" + id),
        localStorage.getItem("atlas.claude.v1:" + id),
      ],
      id,
    );
  await visit("/#settings");
  await seed(companyId);
  await button("New workspace").click();
  await label("New workspace name").fill("Device only");
  await button("Create and open").click();
  await expect(p.locator(".atlas-local-brand")).toContainText("Device only", { timeout: 15000 });
  await ready();
  const second = (await get("/api/companies"))[0].id;
  assert.notEqual(second, companyId);
  await seed(second);
  await visit("/#settings");
  await p.getByText("Workspace storage", { exact: true }).click();
  await p.getByText("Data on this device", { exact: true }).click();
  await label("Save quota history").uncheck();
  await button("Clear quick note").click();
  await button("Cancel").click();
  assert.deepEqual(await read(second), ["Fixture", "[]", "[]"]);
  await button("Clear quick note").click();
  await button("Clear data").click();
  await button("Clear quota history").click();
  await button("Clear data").click();
  assert.deepEqual(await read(second), [null, null, null]);
  assert.deepEqual(await read(companyId), ["Fixture", "[]", "[]"]);
  await restart();
  await p.reload();
  await ready();
  await p.getByText("Data on this device", { exact: true }).click();
  await expect(label("Save quota history")).not.toBeChecked();
  await button("Manage readings").click();
  assert.equal(new URL(p.url()).hash, "#personal");
  console.log("Scoped device controls, cancel, storage inspection, opt-out and restart passed.");
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
