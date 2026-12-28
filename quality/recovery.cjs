const { run, expect, assert } = require("./harness.cjs");
const { readFileSync } = require("node:fs");
run(async ({ p, b, url, visit, get, post, ep, companyId, button, label, shot, ready, restart }) => {
  const add = (title, n) =>
    post(ep("todos"), {
      action: "create",
      title,
      project: "",
      dueDate: null,
      id: crypto.randomUUID(),
      expectedRevision: n,
      requestId: crypto.randomUUID(),
    });
  await add("Private item 1", 0);
  await visit("/");
  await p.locator(".wu-panel textarea").fill("Personal note fixture");
  await p.getByRole("link", { name: "Settings", exact: true }).click();
  await button("Back up here").click();
  await label("Backup name").fill("Stable");
  await button("Create recovery point").click();
  await p.getByText("Recovery point saved and checked.").waitFor();
  await button("Verify").click();
  await p.getByText(/File checksums match/).waitFor();
  await add("Private item 2", 1);
  await button("Export").click();
  await label("Backup password").fill("testing purpose only");
  await label("Confirm password").fill("testing purpose only");
  const dl = p.waitForEvent("download");
  await button("Download encrypted file").click();
  const file = await dl;
  const buffer = readFileSync(await file.path());
  assert(!buffer.includes("Private item 1"));
  assert(!buffer.includes("Personal note fixture"));
  await button("Restore").click();
  await p.getByRole("dialog").getByRole("checkbox").check();
  await Promise.all([p.waitForEvent("load"), button("Restore workspace").click()]);
  await ready();
  const current = async () => (await get("/api/companies"))[0].id;
  const first = await current();
  assert.notEqual(first, companyId);
  assert.equal((await get(ep("todos").replace(companyId, first))).items.length, 1);
  await button("Import").click();
  await label("Backup file").setInputFiles({
    name: file.suggestedFilename(),
    mimeType: "application/octet-stream",
    buffer,
  });
  await label("Backup password").fill("wrong passphrase");
  await button("Check file").click();
  await p.getByText(/incorrect or the file is damaged/).waitFor();
  assert.equal(await current(), first);
  await label("Backup password").fill("testing purpose only");
  await button("Check file").click();
  await p.getByText(/2 tasks · 0 projects/).waitFor();
  await shot("import");
  await p.getByRole("dialog").getByRole("checkbox").check();
  await Promise.all([p.waitForEvent("load"), button("Restore workspace").click()]);
  await ready();
  await restart();
  await p.reload();
  await ready();
  const second = await current();
  assert.notEqual(first, second);
  assert.equal((await get(ep("todos").replace(companyId, second))).items.length, 2);
  await p.getByRole("link", { name: "Home", exact: true }).click();
  await expect(p.locator(".wu-panel textarea")).toHaveValue("Personal note fixture");
  console.log(
    "Local point, checksum verification, AES encrypted export, bad passphrase, restore, quick note, cross-restart verified",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
