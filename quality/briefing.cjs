const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, post, ep, label, button, ready, restart, visit, shot }) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(Date.now());
  const task = id();
  await post(ep("todos"), {
    action: "create",
    title: "Package candidate",
    id: task,
    project: "",
    dueDate: today,
    meta: { priority: "urgent" },
    expectedRevision: 0,
    requestId: id(),
  });
  await post(ep("todos"), {
    action: "create",
    title: "Scheduled review",
    id: id(),
    project: "",
    dueDate: null,
    meta: { block: { day: today, from: "11:20", until: "11:50" } },
    expectedRevision: 1,
    requestId: id(),
  });
  const write = (action, data, rev) =>
    post(ep("planner"), { expectedRevision: rev, requestId: id(), change: { action, data } });
  await write(
    "events",
    {
      id: id(),
      title: "Planning",
      color: "iris",
      from: null,
      until: null,
      day: today,
      ends: null,
      repeat: null,
      project: "",
      location: "",
    },
    0,
  );
  await write(
    "jobs",
    {
      id: id(),
      title: "Validation run",
      color: "iris",
      schedule: "Daily",
      agent: "QA",
      next: null,
      description: "",
      enabled: true,
      history: [{ result: "failed", at: new Date(Date.now() - 10000).toISOString(), note: "" }],
    },
    1,
  );
  await write(
    "goals",
    {
      title: "Ship beta",
      id: id(),
      color: "ocean",
      archived: false,
      description: "",
      unit: "tasks",
      target: 1,
      due: today,
      project: "",
      source: "tasks",
      routine: null,
      parent: null,
    },
    2,
  );
  await visit("/#insights");
  await button("Daily briefing").click();
  const dialog = p.getByRole("dialog");
  for (const text of [
    "Package candidate",
    "Scheduled review",
    "11:20–11:50",
    "Ship beta",
    "Planning",
    "Validation run",
    "1 failure",
    "Last run failed",
  ])
    await expect(dialog).toContainText(text);
  await dialog.getByText("Briefing topics").click();
  await dialog.getByLabel("Agents and automations", { exact: true }).uncheck();
  await expect(dialog).not.toContainText("Validation run");
  await p.keyboard.press("Escape");
  await restart();
  await p.reload();
  await ready();
  await p.keyboard.press("Control+k");
  await dialog.getByRole("button", { name: "Daily briefing", exact: true }).click();
  await expect(dialog).toContainText("Package candidate");
  await expect(dialog).not.toContainText("Validation run");
  await shot("briefing");
  await dialog.getByRole("button", { name: /Package candidate/ }).click();
  await expect(p).toHaveURL(new RegExp("#tasks/" + task + "$"));
  await expect(dialog).toContainText(/Edit task/);
  console.log(
    "Priorities, calendar, tracker failures, goal targets, topic persistence, Ctrl+K and direct editor link verified",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
