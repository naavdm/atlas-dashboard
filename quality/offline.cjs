const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, label, shot, post, ep, get, ready, stop, start, restart }) => {
  await p.addInitScript(() =>
    Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true }),
  );
  await visit("/#tasks");
  await button("New task").click();
  const title = label("Task title");
  await title.fill("First without internet");
  await button("Create task").click();
  await button("Edit First without internet").waitFor();
  const first = (await get(ep("todos"))).items[0];
  await button("Edit First without internet").click();
  await title.fill("Draft A");
  const committed = {
    action: "edit",
    id: first.id,
    project: "",
    title: "Other tab",
    dueDate: null,
    requestId: id(),
    expectedRevision: 1,
  };
  await post(ep("todos"), committed);
  await button("Save changes").click();
  await button("Load saved version").waitFor();
  await p.getByText("View saved task", { exact: true }).click();
  await expect(p.getByRole("dialog")).toContainText("Other tab");
  await expect(title).toHaveValue("Draft A");
  await button("Keep my draft").click();
  await button("Save changes").click();
  await button("Edit Draft A").waitFor();
  await button("New task").click();
  await title.fill("Committed but unacknowledged");
  let aborted = false;
  await p.route("**/todos/*", async (r) => {
    if (aborted || r.request().method() !== "POST") return r.continue();
    aborted = true;
    await r.fetch();
    await r.abort("failed");
  });
  await button("Create task").click();
  await p
    .getByRole("dialog")
    .getByText(/confirm the update/)
    .waitFor();
  assert.equal((await get(ep("todos"))).items.length, 2);
  await button("Create task").click();
  await p.getByRole("dialog").waitFor({ state: "detached" });
  assert.equal((await get(ep("todos"))).items.length, 2);
  await p.unroute("**/todos/*");
  await stop();
  await button("Refresh workspace").click();
  await button("Retry now").waitFor();
  await expect(button("Edit Draft A")).toBeVisible();
  await shot("offline");
  await button("New task").click();
  await title.fill("Saved after a restart");
  await button("Create task").click();
  await p
    .getByRole("dialog")
    .getByText(/confirm the update/)
    .waitFor();
  await start();
  await p.evaluate(() => window.dispatchEvent(new Event("online")));
  await button("Retry now").waitFor({ state: "detached" });
  await expect(title).toHaveValue("Saved after a restart");
  await button("Create task").click();
  await button("Edit Saved after a restart").waitFor();
  await restart();
  await p.reload();
  await ready();
  const { items } = await get(ep("todos"));
  assert.equal(items.length, 3);
  await button("Edit Saved after a restart").waitFor();
  console.log(
    "Browser reporting offline, concurrent edits, dropped acknowledgement, host outage, reconnect, draft retry and restart passed",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
