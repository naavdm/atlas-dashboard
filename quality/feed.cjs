const { run, expect, assert } = require("./harness.cjs");
run(async ({ p, visit, button, label, shot, get, post, ep, ready, restart }) => {
  const id = () => crypto.randomUUID();
  const now = Date.now();
  for (let i = 0; i < 5; i++) {
    const data = {
      id: id(),
      kind: "manual",
      at: new Date(now - i * 86400000).toISOString(),
      minutes: 30 + i * 15,
      project: "Release",
      title: "Prepare",
    };
    await post(ep("planner"), { expectedRevision: i, requestId: id(), change: { action: "time", data } });
  }
  const uid = id();
  await post(ep("todos"), {
    action: "create",
    id: uid,
    requestId: id(),
    expectedRevision: 0,
    title: "Ship feature",
    project: "Release",
    dueDate: null,
  });
  await post(ep("todos"), { action: "complete", done: true, id: uid, requestId: id(), expectedRevision: 1 });
  await visit("/#activity");
  await p.getByText("Host CPU").waitFor();
  const status = await get(ep("system"));
  assert(status.memory > 0);
  assert(status.cpu >= 0 && status.cpu <= 100);
  assert(status.available > 0);
  await label("Area").selectOption("tasks");
  await expect(p.locator(".st-panel button.st-row")).toHaveCount(2);
  await shot("activity");
  await p.getByRole("link", { name: "Insights", exact: true }).click();
  await p.getByText(/You checked off 1 task/).waitFor();
  await p.getByText(/100% of your logged time/).waitFor();
  await button("Minutes").click();
  await p.getByRole("slider").press("Home");
  await shot("insights");
  assert.equal(
    (await get(ep("activity"))).some((x) => x.target === "Ship feature"),
    true,
  );
  console.log("System, task logs, activity filters and calculated time and task insights verified");
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
