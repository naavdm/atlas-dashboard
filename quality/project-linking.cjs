const { run, expect, assert, scratch } = require("./harness.cjs");
const { randomUUID: uuid } = require("node:crypto");
const { mkdtempSync, mkdirSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const home = mkdtempSync(scratch + "/synthetic-");
mkdirSync(home + "/.codex");
const db = new DatabaseSync(home + "/.codex/state_5.sqlite");
db.exec("create table threads (id, model_provider,cwd,model,tokens_used,updated_at)");
db.prepare("insert into threads values (?,?,?,?,?,?)").run(
  "t",
  "Synthetic",
  "/code/studio",
  "Sample",
  11000,
  Math.floor(Date.now() / 1000),
);
db.close();
assert(!process.argv.includes("--live"), "Use the local provider fixtures only");
run(
  async ({ p, visit, button, label, shot, get, ep, restart, post }) => {
    const main = p.locator("#main-content"),
      dialog = p.getByRole("dialog");
    const review = p.getByRole("dialog", { name: "Review shared links" });
    const todos = () => get(ep("todos"));
    const sources = async () => (await get(ep("connections"))).sources;
    const openImport = async () => {
      await button("Import project").click();
      await expect(dialog).toContainText("Import project");
    };
    const saved = async () => {
      await expect(dialog).toHaveCount(0);
      await button("Edit project").waitFor();
    };
    const create = async () => {
      await button("Create project").click();
      await saved();
    };
    const fits = async (scope) => assert(await scope.evaluate((el) => el.clientWidth >= el.scrollWidth - 1));
    await p.setViewportSize({ width: 390, height: 844 });
    await visit("/#projects");
    await openImport();
    await label("Repository URL").fill("https://github.com/Test/Tool.git");
    await label("Project name").fill("Tool");
    await create();
    await expect(main).toContainText("Repository · github.com/test/tool");
    const connect = button("Connect GitHub · test/tool");
    await connect.waitFor();
    await fits(main);
    await shot("project-link");
    await connect.tap();
    await expect(label("Owner/repository")).toHaveValue("test/tool");
    assert.equal((await sources()).length, 0, "saving a URL or opening a form must not create a connection");
    await p.keyboard.press("Escape");
    await expect(connect).toBeFocused();
    await connect.press("Enter");
    await button("Connect and check").click();
    await expect(dialog).toContainText("5 issues");
    await button("Done").click();
    await expect(button("Manage GitHub · Connected · test/tool")).toBeVisible();
    assert.equal((await todos()).items.length, 0, "checking must not create tasks");
    assert.equal((await sources()).length, 1);

    // The fixture reader is local and can only see the scratch DB. Path matching
    // requires separate permission and applies to this source across all projects.
    await button("All projects").click();
    await openImport();
    await button("Local directory").click();
    await label("Local directory").fill("/code/studio");
    await expect(label("Project name")).toHaveValue("");
    await label("Directory label").fill("Editor");
    await expect(label("Project name")).toHaveValue("Editor");
    await create();
    await p.getByText("Match AI sessions by folder", { exact: true }).click();
    await shot("match-folders");
    await button("Connect Codex sessions").tap();
    const optIn = dialog.getByRole("checkbox", { name: /Match project folders/ });
    await expect(optIn).not.toBeChecked();
    assert.equal((await sources()).length, 1);
    await optIn.check();
    await button("Connect and check").click();
    await button("Done").click();
    await expect(main).toContainText(/AI · 11[kK] tokens/);
    const codex = button("Codex sessions · Matching on · Connected");
    await codex.click();
    await expect(optIn).toBeChecked();
    await button("Close dialog").click();
    assert.equal((await sources()).length, 2);
    assert(!JSON.stringify(await todos()).includes("/code/studio"));

    await button("All projects").click();
    await openImport();
    await button("Local directory").click();
    await label("Local directory").fill("/code/studio/");
    await label("Project name").fill("editor");
    await button("Create project").click();
    await expect(dialog).toContainText("That name is already in use");
    await label("Project name").fill("Shared");
    const before = await todos();
    await button("Create project").click();
    await expect(review).toContainText("Already linked to Editor");
    await expect(review).not.toContainText("/code");
    await expect(button("Keep editing")).toBeFocused();
    await fits(review);
    await shot("shared-confirmation");
    await p.keyboard.press("Escape");
    await expect(label("Project name")).toHaveValue("Shared");
    assert.equal((await todos()).revision, before.revision);
    await button("Create project").click();
    await button("Share and save").click();
    await saved();
    await expect(main).toContainText("Review matches · 1 session");
    await expect(main).not.toContainText(/AI · 11[kK] tokens/);

    // The primary repository field in Edit project sits outside the links fold.
    await button("Edit project").click();
    await label("GitHub repository").fill("Test/Tool");
    await button("Save project").click();
    await expect(review).toContainText("Already linked to Tool");
    await p.keyboard.press("Escape");
    await expect(label("GitHub repository")).toHaveValue("Test/Tool");
    assert.equal((await todos()).projects.find((pr) => pr.name === "Shared").repository, "");
    await button("Save project").click();
    await button("Share and save").click();
    await saved();
    await p.getByText("Project connections", { exact: true }).click();
    await expect(button("Manage GitHub · Connected · test/tool")).toHaveCount(1);
    await p.locator(".project-repository > summary").filter({ hasText: "5 open issues" }).click();
    await button("Copy to Tasks").first().click();
    await expect(label("Project")).toHaveValue("Shared");
    await button("Create task").click();
    await expect(dialog).toHaveCount(0);
    assert.equal((await todos()).items[0].project, "Shared");
    await button("Edit project").click();
    await label("Project name").fill("Shared copy");
    await button("Save project").click();
    await saved();

    await p.setViewportSize({ width: 320, height: 780 });
    await button("All projects").click();
    await openImport();
    const repo = "group/subgroup/" + "a".repeat(55);
    await label("Repository URL").fill("https://gitlab.com/" + repo + ".git");
    await label("Project name").fill("Nested");
    await create();
    const gitlab = button("Connect GitLab · " + repo);
    await gitlab.waitFor();
    await fits(main);
    await shot("nested-project");
    await gitlab.click();
    await expect(label("Group/project")).toHaveValue(repo);
    await button("Close dialog").click();
    assert.equal((await sources()).length, 2);

    // If another window changes the workspace during review, the old draft
    // cannot overwrite that change or create any new ambiguous match.
    await button("Edit project").click();
    await label("GitHub repository").fill("test/tool");
    await button("Save project").click();
    await expect(review).toContainText("Shared copy");
    const latest = await todos();
    const other = latest.projects.find((x) => x.name === "Tool");
    const changed = await post(ep("projects"), {
      action: "saveProject",
      expectedRevision: latest.revision,
      requestId: uuid(),
      previous: "Tool",
      project: { ...other, target: "2032-05-04" },
    });
    await button("Share and save").click();
    await expect(dialog).toContainText(/workspace changed|another window/i);
    assert.equal((await todos()).revision, changed.revision);
    assert.equal((await todos()).projects.find((x) => x.name === "Nested").repository, "");
    await button("Close project").click();
    await restart();
    await visit("/#projects/Editor");
    await expect(main).toContainText("Review matches · 1 session");
    await expect(main).not.toContainText(/AI · 11[kK] tokens/);
    assert.equal((await todos()).items[0].project, "Shared copy");
    console.log(
      "Project repository and AI setup, scoped copies, shared-link review, stale approval and restart passed",
    );
  },
  { env: { ATLAS_USER_HOME: home }, starter: "developer", touch: true },
);
