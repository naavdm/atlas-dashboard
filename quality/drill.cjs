const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, label, shot, post, ep, get, ready, restart, companyId }) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(new Date());
  await post(ep("todos"), {
    action: "create",
    title: "Finish setup",
    id: id(),
    project: "App",
    dueDate: today,
    expectedRevision: 0,
    requestId: id(),
  });
  await post(ep("planner"), {
    expectedRevision: 0,
    requestId: id(),
    change: {
      action: "goals",
      data: {
        title: "Check setup",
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
    },
  });
  await p.route("**/api/companies", async (r) => {
    const out = await r.fetch(),
      data = await out.json();
    data[0].quotaSources.codex = true;
    await r.fulfill({ response: out, json: data });
  });
  let hits = 0;
  await p.route("**/api/workspace/atlas/owner/quota/**", async (r) => {
    hits++;
    await r.fulfill({
      json: {
        status: "ready",
        at: Date.now(),
        windows: [
          { minutes: 10080, reset: Date.now() + 3600000, used: 88 },
          { minutes: 300, reset: Date.now() - 4000, used: 96 },
        ],
      },
    });
  });
  await p.addInitScript(
    (company) =>
      localStorage.setItem(
        "atlas.studio.v1:" + company,
        JSON.stringify({ reminders: true, reminderItems: ["goals", "quota", "builds"], quotaThreshold: 15 }),
      ),
    companyId,
  );
  await visit();
  await p.getByRole("checkbox", { name: "Finish setup", exact: true }).click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await expect.poll(async () => (await get(ep("todos"))).items[0].completedAt).toBeTruthy();
  await button("Notifications").click();
  const modal = p.getByRole("dialog");
  await expect(modal).toContainText("Goal reached · Check setup");
  await expect(modal).toContainText("Weekly quota · 12% left");
  await expect(modal).not.toContainText("4% left");
  await p.keyboard.press("Escape");
  for (const [name, route] of Object.entries({
    Tasks: "tasks",
    Projects: "projects",
    "AI Usage": "usage",
    Personal: "personal",
    Time: "time",
    Notes: "notes",
  })) {
    await p
      .getByRole("link", { name: "Open " + name, exact: true })
      .first()
      .click();
    await expect(p).toHaveURL(new RegExp("#" + route + "$"));
    await p.getByRole("link", { name: "Home", exact: true }).click();
  }
  assert(hits <= 2, "Excessive quota checks " + hits);
  console.log(
    "Six direct Home links, one-click completion, goal alert, quota threshold, expired reset and de-duplicated reads passed",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
