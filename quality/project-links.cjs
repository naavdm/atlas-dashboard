const { run, expect, assert, scratch } = require("./harness.cjs");
const { randomUUID, createHash } = require("node:crypto");
const { mkdtempSync, mkdirSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const home = mkdtempSync(scratch + "/isolated-project-");
mkdirSync(home + "/.codex");
const db = new DatabaseSync(home + "/.codex/state_5.sqlite");
db.exec("create table threads (id, model_provider,cwd,model,tokens_used,updated_at);");
db.prepare("insert into threads values (?,?,?,?,?,?)").run(
  "t",
  "Fixture",
  "/code/shared",
  "Model X",
  11000,
  Math.floor(Date.now() / 1000),
);
db.prepare("insert into threads values (?,?,?,?,?,?)").run(
  "u",
  "Fixture",
  "/code/Orbit",
  "Model Y",
  12000,
  Math.floor(Date.now() / 1000),
);
db.close();
run(
  async ({ p, visit, button, label, shot, get, ep, ready, restart, post }) => {
    for (const [source, target] of [
      ["github", "test/Orbit"],
      ["codex", "cli"],
    ]) {
      await post(ep("connections"), {
        action: "connect",
        config: {
          id: randomUUID(),
          enabled: true,
          label: source + " fixture",
          source,
          target,
          minutes: 15,
        },
      });
    }
    let revision = 0;
    for (const [kind, cost] of [
      ["billed", 5],
      ["subscription", 10],
      ["estimate", 33],
    ]) {
      await post(ep("planner"), {
        expectedRevision: revision++,
        requestId: randomUUID(),
        change: {
          action: "usage",
          data: {
            id: randomUUID(),
            provider: "Fixture",
            model: "Fixture model",
            project: "Orbit",
            agent: "Build agent",
            session: "sample-" + kind,
            at: new Date().toISOString(),
            kind,
            cost,
            input: 200,
            output: 100,
            cacheRead: 100,
            cacheWrite: 0,
            reasoning: 0,
          },
        },
      });
    }
    await post(ep("planner"), {
      expectedRevision: revision++,
      requestId: randomUUID(),
      change: {
        action: "time",
        data: {
          id: randomUUID(),
          project: "Orbit",
          title: "Trace startup",
          kind: "manual",
          minutes: 60,
          at: new Date().toISOString(),
        },
      },
    });
    await visit("/#projects/import%2Frepository");
    const modal = p.getByRole("dialog");
    await expect(modal).toContainText("Import project");
    await modal.getByRole("button", { name: /github.com\/test\/orbit/ }).click();
    await modal.getByLabel("Project name").fill("Orbit");
    await shot("import");
    await button("Create project").click();
    await button("Edit project").click();
    await label("Project category").fill("Development");
    await p.getByRole("combobox", { name: "Project priority" }).selectOption("high");
    await label("Hourly rate in USD").fill("72.5");
    await label("AI budget in USD").fill("100");
    await label("Objective").fill("Make the project tooling easier to install and maintain.");
    await p.locator("summary").filter({ hasText: "More repositories" }).click();
    await label("Repository URL").fill("https://gitlab.com/group/api.git");
    await button("Link repository").click();
    await label("Local directory").fill("C:\\Work\\Orbit");
    await label("Directory label").fill("Laptop");
    await button("Link directory").click();
    await modal.getByText(/Laptop ·/).waitFor();
    await button("Save project").click();
    await modal.waitFor({ state: "detached" });
    await expect(label("Project AI budget used")).toHaveAttribute("value", "15");
    await expect(p.locator("strong").filter({ hasText: /72.50/ })).toBeVisible();
    await p.locator("summary").filter({ hasText: "Models, agents and sessions" }).click();
    await expect(p.getByText("Fixture model", { exact: true })).toBeVisible();
    await expect(p.getByText("Build agent", { exact: true })).toBeVisible();
    await p.locator("summary").filter({ hasText: "Models, agents and sessions" }).click();
    await expect(p.getByText("gitlab.com/group/api", { exact: true })).toBeVisible();
    const connected = p.locator(".st-panel").filter({ hasText: "github fixture" });
    await connected.locator("summary").first().click();
    await button("Copy to Tasks").first().click();
    await expect(modal.getByLabel("Project", { exact: true })).toHaveValue("Orbit");
    await button("Create task").click();
    await modal.waitFor({ state: "detached" });
    await expect(p.getByRole("checkbox", { name: "Test issue 1" })).toBeVisible();
    await button("Add note").click();
    await label("Title").fill("Ship the API first");
    await label("Note text").fill("Release ahead of the client update.");
    await label("Record as a project decision").check();
    await button("Save note").click();
    await modal.waitFor({ state: "detached" });
    await p.locator("summary").filter({ hasText: "Decisions" }).click();
    await expect(p.getByRole("button", { name: /Ship the API first/ })).toBeVisible();
    const project = (await get(ep("todos"))).projects[0];
    assert.equal(project.repository, "test/orbit");
    assert.equal(project.category, "Development");
    assert.equal(project.priority, "high");
    assert.equal(project.hourlyRate, 72.5);
    assert.equal(project.directories[0].key, createHash("sha256").update("c:/work/orbit").digest("hex"));
    assert.ok(!JSON.stringify(project).includes("Work"));
    // The basename suggests Orbit without silently counting its tokens.
    const review = p.locator("summary").filter({ hasText: "Review matches" });
    await expect(p.locator("strong").filter({ hasText: /^1\.2k tokens$/i })).toBeVisible();
    await expect(review).toHaveText(/1 session\b/);
    await review.click();
    await p.getByRole("button", { name: /Model Y/ }).click();
    await p.getByRole("button", { name: "Orbit", exact: true }).click();
    await expect(label("Assign to project")).toHaveValue("Orbit");
    await shot("project-session");
    await button("Assign session").click();
    await expect(review).toHaveCount(0);
    await expect(p.locator("strong").filter({ hasText: /^13\.2k tokens$/i })).toBeVisible();
    await button("All projects").click();
    await button("Project rules").click();
    await modal.locator("summary").filter({ hasText: "Review matches" }).click();
    await modal.getByRole("button", { name: /codex fixture/ }).click();
    await label("Assign to project").fill("Orbit");
    await shot("review");
    await button("Assign session").click();
    await expect(modal).not.toContainText("Review matches");
    await p.keyboard.press("Escape");
    await button("Track Orbit").click();
    await button("Edit project").click();
    await label("Project name").fill("Renamed Orbit");
    await button("Save project").click();
    await modal.waitFor({ state: "detached" });
    await button("Archive project").click();
    await button("Restore project").waitFor();
    await restart();
    await p.reload();
    await ready();
    await button("All projects").click();
    await expect(button("Track Renamed Orbit")).toHaveCount(0);
    await label("Filter projects").selectOption("archived");
    await button("Track Renamed Orbit").click();
    await button("Restore project").click();
    await button("Archive project").waitFor();
    await p.evaluate(() => document.querySelector("main")?.scrollTo(0, 0));
    await shot("project");
    const assignments = (await get(ep("planner"))).assignments;
    assert.equal(assignments.length, 2);
    assert(assignments.every(({ data }) => data.project === "Renamed Orbit"));
    const note = (await get(ep("planner"))).notes[0].data;
    assert.equal(note.project, "Renamed Orbit");
    assert.equal(note.decision, true);
    const final = (await get(ep("todos"))).projects[0];
    assert.equal(final.id, project.id);
    assert.equal(final.archived, false);
    for (const width of [320, 768, 1280, 2560]) {
      await p.setViewportSize({ width, height: width > 1600 ? 1200 : 850 });
      await p.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      assert(
        await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        "overflow on " + width,
      );
      if (width === 320) await shot("project-mobile");
    }
    console.log(
      "Connected fixture repository import, directories, session review, archive, restart and rename passed.",
    );
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
