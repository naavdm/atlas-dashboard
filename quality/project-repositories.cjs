const { run, assert, expect, save, scratch, preload } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID } = require("node:crypto");
const { join } = require("node:path");
const { readFileSync } = require("node:fs");
const path = join(scratch, "reads.txt");
const reads = () => readFileSync(path, "utf8").split("\n").length - 1;

run(
  async ({ p, visit, get, post, ep, button, ready, restart, shot }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const add = async (source, target, label, extra = {}) => {
      const id = randomUUID();
      await post(ep("connections"), {
        action: "connect",
        config: { id, source, target, enabled: true, minutes: 0, label, ...extra },
      });
      return id;
    };
    const alt = await add("github", "TEAM/Core", "Open source reviews from the public GitHub account");
    const core = await add("github", "team/core", "Maintainer");
    const lab = await add("gitlab", "team/app", "App", { gitlabTracking: { milestones: false } });
    await add("bitbucket", "team/client", "Web");
    const sources = (await get(ep("connections"))).sources;
    assert.ok(sources.every((r) => !!r.updated && !r.error));
    const identity = sources.find((r) => r.config.id === lab).data.gitlabIdentity;
    assert.ok(identity);
    const initial = reads();
    await post(ep("projects"), {
      action: "saveProject",
      previous: null,
      requestId: randomUUID(),
      expectedRevision: 0,
      project: {
        name: "Portal",
        color: "mint",
        cover: null,
        target: null,
        release: "",
        repository: "team/core",
        repositories: ["gitlab.com/team/app", "bitbucket.org/team/client", "github.com/team/docs"],
        gitlabPins: [{ repository: "gitlab.com/team/app", identity }],
        links: [],
        milestones: [],
      },
    });

    // Older path-only links must be reviewed when verification is enabled.
    await post(ep("projects"), {
      action: "saveProject",
      previous: null,
      requestId: randomUUID(),
      expectedRevision: 1,
      project: {
        name: "Release",
        color: "mint",
        cover: null,
        target: null,
        release: "",
        repository: "team/core",
        repositories: ["gitlab.com/team/app"],
        links: [],
        milestones: [],
      },
    });

    await visit("/#projects/Release");
    const heading = p.locator("#setting-project-repositories");
    const panel = p.locator(".st-panel").filter({ has: heading });
    const rows = panel.locator(".project-repository");
    const row = (name) => rows.filter({ has: p.locator("summary strong", { hasText: name }) });
    const github = row("team/core"),
      gitlab = row("team/app"),
      bb = row("team/client"),
      docs = row("team/docs");
    const summary = github.locator("summary");
    const jump = button("View repository activity");
    const top = () => panel.evaluate((el) => el.scrollIntoView({ block: "start" }));
    const fits = async () => {
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.deepEqual(
        await rows.evaluateAll((rs) =>
          rs.filter((r) => r.scrollWidth > r.clientWidth + 1).map((r) => [r.clientWidth, r.scrollWidth]),
        ),
        [],
      );
    };

    await expect(gitlab.locator("summary")).toContainText("Review GitLab link");
    await gitlab.locator("summary").press("Enter");
    await expect(gitlab).not.toContainText("Examine release docs");
    await expect(gitlab.getByRole("button", { name: "Copy to Tasks" })).toHaveCount(0);
    await button("Review GitLab repository").click();
    await expect(p.getByLabel("Project name", { exact: true })).toHaveValue("Release");
    await p.keyboard.press("Escape");
    await expect(p.getByRole("dialog")).toHaveCount(0);
    assert.equal((await get(ep("todos"))).revision, 2);

    await visit("/#projects/Portal");
    await jump.click();
    await expect(heading).toBeFocused();
    await expect(rows).toHaveCount(4);
    await expect(summary).toContainText("2 connections");
    await expect(bb.locator("summary")).toContainText("Partial read");
    await expect(bb.locator("summary")).not.toContainText("0 open");
    await expect(docs.locator("summary")).toContainText("Link only");
    await expect(gitlab.locator("summary")).toContainText("GitLab");
    await p.keyboard.press("Shift+P");
    await button("Reveal workspace").waitFor();
    await expect(heading).toBeHidden();
    await button("Reveal workspace").click();
    await button("Project sections").click();
    await p
      .getByRole("dialog")
      .getByRole("button", { name: /^Repository activity/ })
      .press("Enter");
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await summary.press("Enter");
    const choice = github.getByLabel("Connection for team/core");
    await choice.selectOption(alt);
    await expect(github).toContainText("Alternate issue");
    await expect(github).not.toContainText("Ship keyboard shortcuts");
    await expect(summary).not.toContainText("failed run");
    await choice.selectOption(core);
    await expect(github).toContainText("Ship keyboard shortcuts");
    await expect(github).not.toContainText("Alternate issue");
    for (const phrase of [
      "1 open issue",
      "1 open review",
      "1 release",
      "UTC",
      "3 runs",
      "1 failed run",
      "1 pending run",
      "in sample",
    ])
      await expect(summary).toContainText(phrase);
    await summary.press("Space");
    await expect(choice).toBeHidden();
    await jump.click();
    await expect(heading).toBeFocused();
    await top();
    await fits();
    await shot("desktop");
    await gitlab.locator("summary").press("Enter");
    await expect(gitlab).toContainText("Examine release docs");
    await expect(gitlab).not.toContainText("Alternate issue");
    await gitlab.locator("summary").press("Enter");
    await docs.locator("summary").press("Enter");
    await docs.getByRole("button", { name: "Connection options" }).click();
    await expect(button("Connect GitHub · team/docs")).toBeFocused();
    await expect(p.getByRole("dialog")).toHaveCount(0);
    await docs.locator("summary").press("Enter");

    await p.setViewportSize({ width: 390, height: 844 });
    await jump.tap();
    await expect(heading).toBeFocused();
    await top();
    await fits();
    await shot("phone");
    await bb.locator("summary").tap();
    await expect(bb).toContainText("Pull requests unavailable");
    await expect(bb).toContainText("Update assets");
    await bb.locator("summary").tap();
    await summary.tap();
    await expect(choice).toHaveValue(core);
    await p.setViewportSize({ width: 320, height: 780 });
    await top();
    await fits();
    await shot("phone-reader");
    const findings = await check(p);
    save("access.json", findings);
    assert.deepEqual(findings, []);
    await github.getByRole("button", { name: "Connection options" }).tap();
    await expect(p.locator('[data-repo-reader="' + core + '"]')).toBeFocused();
    await jump.tap();
    await github.getByLabel("Source item type").selectOption("issue");
    await expect(github).not.toContainText("Review scrolling");
    await github.getByRole("button", { name: "Copy to Tasks", exact: true }).tap();
    const dialog = p.getByRole("dialog");
    await expect(dialog.getByLabel("Project", { exact: true })).toHaveValue("Portal");
    assert.equal((await get(ep("todos"))).items.length, 0);
    await button("Create task").tap();
    await dialog.waitFor({ state: "detached" });
    const tasks = (await get(ep("todos"))).items;
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].project, "Portal");
    assert.equal(tasks[0].title, "Ship keyboard shortcuts");
    assert.equal(reads(), initial);

    await post(ep("connections"), {
      action: "edit",
      config: { ...sources.find((s) => s.config.source === "bitbucket").config, enabled: false },
    });
    await restart();
    await p.reload();
    await ready();
    await expect(rows).toHaveCount(4);
    await expect(summary).toContainText("Awaiting refresh");
    await expect(summary).not.toContainText("failed run");
    await expect(gitlab.locator("summary")).toContainText("Verify GitLab");
    await expect(bb.locator("summary")).toContainText("Paused");
    await bb.locator("summary").tap();
    await expect(bb).toContainText("Checking is paused");
    await expect(bb).not.toContainText("Update assets");
    assert.equal((await get(ep("todos"))).items.length, 1);
    assert.equal(reads(), initial);
    console.log(
      "Repository samples, keyboard + touch drill-down, duplicate reader selection, task consent, no extra reads, restart and accessibility passed.",
    );
  },
  {
    touch: true,
    starter: "developer",
    env: { NODE_OPTIONS: preload("project-repositories-fixture.mjs"), ATLAS_FIXTURE_READS: path },
  },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
