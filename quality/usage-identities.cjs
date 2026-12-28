// Isolated planner records. No accounts, personal histories or external requests.
const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
const { check } = require("./audit.cjs");

run(async ({ p, visit, button, label, post, get, ep, restart, shot }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const now = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(Date.now());
  const day = (n) => new Date(Date.parse(now) - n * 86400000).toISOString().slice(0, 10);
  let revision = 0;
  const change = (change) => post(ep("planner"), { expectedRevision: revision++, requestId: id(), change });
  const jobs = [id(), id()].sort();
  const job = (id, title) =>
    change({
      action: "jobs",
      data: {
        id,
        title,
        color: "ocean",
        schedule: "Daily",
        agent: "Build",
        description: "",
        enabled: true,
        next: null,
        history: [],
      },
    });
  for (const uuid of [...jobs].reverse()) await job(uuid, "Nightly");
  const values = [600, 100, 200, 100];
  const names = ["Unassigned", "", "Unassigned", "Other"];
  const entries = names.map((name, i) => ({
    id: id(),
    provider: "Example",
    model: name,
    project: name,
    agent: name,
    session: "sample-" + i,
    jobId: jobs[i % 2],
    at: day(1 + i) + "T11:00:00.000Z",
    input: values[i],
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    kind: "billed",
    cost: values[i] / 100,
  }));
  await change({ action: "usageImport", id: id(), entries });
  const layout = async (mode) => {
    const { preferences, revision } = await get(ep("home-layouts"));
    preferences.layout.hidden = preferences.layout.hidden.filter((id) => id !== "usage");
    preferences.layout.settings = { ...preferences.layout.settings, usage: [mode] };
    await post(ep("home-layouts"), { expectedRevision: revision, preferences });
    await visit("/");
  };
  const home = p.locator(".ac-usage");
  const stats = p.locator(".st-metrics.overview-band .st-stat").first();
  const ledger = p.locator(".st-ledger");
  const modal = p.getByRole("dialog");
  const assertUsage = async (field, name, tokens, records) => {
    await expect(button(field + " · " + name + " ×")).toBeVisible();
    await expect(stats).toContainText(tokens + " total");
    await expect(ledger).toHaveCount(records);
  };
  const rank = (name) => p.locator(".st-rank").filter({ has: p.getByText(name, { exact: true }) });
  const audit = async () => {
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.deepEqual(
      (await check(p)).filter((e) => ["critical", "serious"].includes(e.impact)),
      [],
    );
  };
  await visit("/#projects");
  await button("New project").click();
  await label("Project name").fill("Unassigned");
  await label("AI budget in USD").fill("20");
  await button("Save project").click();
  await expect(p.getByLabel("Project AI budget used")).toHaveAttribute("value", "40");
  await expect(p.locator(".st-source-note").filter({ has: button("AI usage") })).toContainText("800 tokens");
  await button("AI usage").click();
  await assertUsage("Project", "“Unassigned”", 800, 2);
  await button("Clear filters").click();
  await expect(rank("“Unassigned”")).toContainText("800");
  await expect(rank("Unassigned")).toContainText("100");
  await rank("Unassigned").click();
  await assertUsage("Project", "Unassigned", 100, 1);
  assert(!/[\u0000-\u0008\u000e-\u001f]/.test(await p.locator("body").innerText()));
  await button("Clear filters").click();
  await label("Group by").selectOption("job");
  await expect(rank("Nightly · 1")).toContainText("800");
  await expect(rank("Nightly · 2")).toContainText("200");
  await rank("Nightly · 2").click();
  await assertUsage("Automation", "Nightly · 2", 200, 2);
  await button("Filters").click();
  const jobsSelect = modal.getByRole("combobox", { name: "Automation", exact: true });
  await expect(jobsSelect).toHaveValue(jobs[1]);
  await jobsSelect.selectOption({ label: "Nightly · 1" });
  await button("Apply filters").click();
  await assertUsage("Automation", "Nightly · 1", 800, 2);
  await p.setViewportSize({ width: 390, height: 844 });
  await audit();
  await shot("job-identities");
  await p.setViewportSize({ width: 1440, height: 940 });
  await button("Log usage").click();
  const choices = modal.getByRole("combobox", { name: "Automation", exact: true });
  await expect(choices.locator("option")).toHaveText([
    "Unassigned",
    "Nightly · 1 · Build",
    "Nightly · 2 · Build",
  ]);
  await button("Close dialog").click();
  await visit("/#insights");
  await button("How Atlas calculated Project share").click();
  await expect(modal).toContainText("“Unassigned”");
  await button("Open project usage").click();
  await assertUsage("Project", "“Unassigned”", 800, 2);
  await visit("/#insights");
  await button("How Atlas calculated Background usage").click();
  await expect(modal).toContainText("Nightly · 1");
  await expect(modal).toContainText("80%");
  await expect(modal).toContainText("Nightly · 2");
  await button("Open automation usage").click();
  await assertUsage("Automation", "Nightly · 1", 800, 2);
  await expect(label("From")).toHaveValue(day(7));
  await expect(label("Through")).toHaveValue(day(1));
  await layout("project");
  await home.getByTitle("Unassigned", { exact: true }).click();
  await assertUsage("Project", "Unassigned", 100, 1);
  await visit("/");
  await home.getByTitle("“Unassigned”", { exact: true }).click();
  await assertUsage("Project", "“Unassigned”", 800, 2);
  await layout("job");
  await home.getByTitle("Nightly · 2", { exact: true }).click();
  await assertUsage("Automation", "Nightly · 2", 200, 2);
  const old = (detail) => visit("/#usage/" + encodeURIComponent(detail));
  const saved = new URL(p.url()).hash;
  await old("30:job:Nightly");
  await expect(button("Automation · Unavailable ×")).toBeVisible();
  await expect(ledger).toHaveCount(0);
  await old("7:project:Unassigned");
  await expect(button("Project · Unavailable ×")).toBeVisible();
  await expect(ledger).toHaveCount(0);
  await old("7:project:Other");
  await assertUsage("Project", "Other", 100, 1);
  await old("job:" + jobs[0]);
  await assertUsage("Automation", "Nightly · 1", 800, 2);
  await visit("/#automations");
  await p.locator(".st-job").filter({ hasText: "Nightly · 2" }).click();
  await modal.getByText("Inspect usage", { exact: false }).click();
  await assertUsage("Automation", "Nightly · 2", 200, 2);
  await job(jobs[1], "Renamed");
  await p.goto("about:blank");
  await restart();
  await visit("/" + saved);
  await assertUsage("Automation", "Renamed", 200, 2);
  await old("30:job:Nightly");
  await assertUsage("Automation", "Nightly", 800, 2);
  await audit();
  // Force the large-list chooser without altering the current 30-day totals.
  const history = Array.from({ length: 155 }, (_, i) => ({
    ...entries[0],
    id: id(),
    project: "Archive " + i,
    session: "archived-" + i,
    jobId: "retired-" + i,
    at: day(45) + "T13:00:00Z",
  }));
  await change({ action: "usageImport", id: id(), entries: history });
  await p.goto("about:blank");
  await old("30:project:Unassigned");
  await expect(button("Project · Unavailable ×")).toBeVisible();
  const project = modal.getByLabel("Project", { exact: true });
  await button("Filters").click();
  await expect(project).toHaveValue("Unavailable");
  await project.fill("Unassigned");
  await button("Apply filters").click();
  await assertUsage("Project", "Unassigned", 100, 1);
  await button("Filters").click();
  await project.fill("“Unassigned”");
  await modal.getByLabel("Automation", { exact: true }).fill("Nightly");
  await button("Apply filters").click();
  await assertUsage("Project", "“Unassigned”", 800, 2);
  await assertUsage("Automation", "Nightly", 800, 2);
  await button("Filters").click();
  await expect(project).toHaveValue("“Unassigned”");
  await expect(modal.getByLabel("Automation", { exact: true })).toHaveValue("Nightly");
  await button("Close dialog").click();
  await button("Clear filters").click();
  await label("Group by").selectOption("job");
  await expect(rank("Nightly")).toContainText("800");
  await expect(rank("Renamed")).toContainText("200");
  console.log(
    "Usage names, missing values, duplicate jobs, project budget, Home/Insight links, restart and large-list filters verified",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
