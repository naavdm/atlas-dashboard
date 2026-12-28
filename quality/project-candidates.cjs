const { run, expect, assert, scratch } = require("./harness.cjs");
const { randomUUID } = require("node:crypto");
const { mkdtempSync, mkdirSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");

// Nine candidate sessions cross the threshold where review normally hides its search field.
const home = mkdtempSync(scratch + "/isolated-candidates-");
mkdirSync(home + "/.codex");
const db = new DatabaseSync(home + "/.codex/state_5.sqlite");
db.exec("create table threads (id, model_provider,cwd,model,tokens_used,updated_at);");
const add = db.prepare("insert into threads values (?,?,?,?,?,?)");
for (let i = 0; i < 9; i++) {
  add.run("session-" + i, "Fixture", "/code/Orbit", "Model " + i, 1000, Math.floor(Date.now() / 1000) - i);
}
db.close();
run(
  async ({ p, visit, button, label, ep, get, post, restart, ready }) => {
    await post(ep("connections"), {
      action: "connect",
      config: {
        id: randomUUID(),
        enabled: true,
        label: "Codex fixture",
        source: "codex",
        target: "cli",
        minutes: 15,
      },
    });
    await post(ep("projects"), {
      action: "saveProject",
      expectedRevision: 0,
      requestId: randomUUID(),
      previous: null,
      project: {
        name: "Orbit",
        color: "mint",
        cover: null,
        target: null,
        release: "",
        repository: "",
        links: [],
        milestones: [],
      },
    });
    await visit("/#projects/Orbit");
    const review = p.locator("summary").filter({ hasText: "Review matches" });
    await expect(review).toHaveText(/9 sessions/);
    await review.click();
    await label("Find a session").fill("Model 3");
    await p.getByRole("button", { name: /Model 3/ }).click();
    await button("Orbit").click();
    await button("Assign session").click();
    await expect(review).toHaveText(/8 sessions/);
    await expect(label("Find a session")).toBeVisible();
    await label("Find a session").fill("");
    await expect(p.getByRole("button", { name: /Model [0-8]/ })).toHaveCount(8);
    await expect(p.getByRole("button", { name: /Model 3/ })).toHaveCount(0);
    await restart();
    await p.reload();
    await ready();
    await expect(review).toHaveText(/8 sessions/);
    await review.click();
    await expect(p.getByRole("button", { name: /Model [0-8]/ })).toHaveCount(8);
    await expect(p.getByRole("button", { name: /Model 3/ })).toHaveCount(0);
    const assignments = (await get(ep("planner"))).assignments;
    assert.equal(assignments.length, 1);
    assert.equal(assignments[0].data.project, "Orbit");
    // The local reader identifies sessions without exposing the original ID.
    assert.match(assignments[0].data.session, /^[a-f0-9]{20}$/);
    console.log("Filtered session review remains usable after assignment and restart.");
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
