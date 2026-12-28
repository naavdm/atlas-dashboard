const { run, expect, preload, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { readFileSync } = require("node:fs");
const { randomUUID } = require("node:crypto");
run(
  async ({ p, visit, button, label, shot, get, ep, post, restart, ready }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const modal = p.getByRole("dialog");
    await visit("/#integrations/connect%3Agitlab");
    await label("Group/project").fill("https://gitlab.com/team/app");
    const opt = label("Verify project and show recent commits");
    await expect(opt).not.toBeChecked();
    const proof = label("Count visible milestone issues");
    await expect(proof).toHaveCount(0);
    await opt.focus();
    await p.keyboard.press("Space");
    await expect(proof).not.toBeChecked();
    await proof.check();
    const title = label("Exact milestone title (optional)");
    await title.fill("Any");
    await button("Connect and check").click();
    await expect(modal).toContainText("GitLab reserves");
    assert.equal((await get(ep("connections"))).sources.length, 0);
    await title.fill("Launch");
    await expect(modal).not.toContainText("GitLab reserves");
    assert.deepEqual(await check(p), []);
    await shot("gitlab-permission");
    await button("Connect and check").click();
    await expect(modal).toContainText("Verified GitLab project");
    await button("Done").click();
    const source = (await get(ep("connections"))).sources[0];
    assert(!source.error, source.error);
    assert.equal(source.config.gitlabTracking.title, "Launch");
    const m = source.data.milestones[0];
    assert.equal(m.closed, 3);
    assert.equal(m.open, 1);
    await visit("/#projects/import%2Frepository");
    await modal.getByRole("button", { name: /gitlab.com\/team\/app/ }).click();
    await expect(modal).toContainText("Verified GitLab project");
    await modal.getByLabel("Project name").fill("Launch tracker");
    await button("Create project").click();
    await button("Edit project").click();
    await p.getByRole("combobox", { name: "Progress method" }).selectOption("github");
    const milestone = p.getByRole("combobox", { name: "Connected milestone" });
    await expect(milestone).toContainText("GitLab · team/app#4 · Launch (3/4)");
    await milestone.selectOption({ index: 1 });
    await expect(modal).toContainText("its visible issues only");
    await expect(modal).toContainText("Preview · 75%");
    await shot("gitlab-proof");
    await button("Save project").click();
    await modal.waitFor({ state: "detached" });
    await expect(p.getByText("75%", { exact: true }).first()).toBeVisible();
    const projectLink = p.getByRole("link", { name: "Open project issues" });
    await expect(projectLink).toHaveAttribute("href", "https://gitlab.com/team/app/-/issues");
    const row = (await get(ep("todos"))).projects[0];
    assert.equal(row.repository, "");
    assert.equal(row.tracking.github.gitlab.project, row.gitlabPins[0].identity);
    assert.equal(row.tracking.github.gitlab.reader, source.config.id);
    const panel = p.locator(".st-panel").filter({ hasText: "Verified GitLab project" });
    await panel.locator("summary").click();
    await expect(panel).toContainText("Examine release docs");
    await expect(panel).toContainText("Commit ab12ab12");
    await shot("gitlab-project");
    assert.deepEqual(await check(p), []);
    await p.setViewportSize({ width: 390, height: 844 });
    await projectLink.scrollIntoViewIfNeeded();
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await shot("gitlab-mobile");
    await p.setViewportSize({ width: 1440, height: 940 });
    await p.getByRole("link", { name: "Settings", exact: true }).click();
    await button("Export").click();
    await label("Backup password").fill("testing purpose only");
    await label("Confirm password").fill("testing purpose only");
    const file = p.waitForEvent("download");
    await button("Download encrypted file").click();
    const bytes = readFileSync(await (await file).path());
    assert(
      bytes.length > 200 && !bytes.includes("Launch tracker") && !bytes.includes("gitlab-private-fixture"),
    );
    await post(ep("connections"), { action: "remove", id: source.config.id });
    await restart();
    await p.reload();
    await ready();
    await visit("/#projects");
    await button("Track Launch tracker").click();
    await expect(p.getByText(/Tracking paused until/)).toBeVisible();
    assert.equal((await get(ep("todos"))).projects[0].tracking.github.gitlab.paused, true);
    await expect(projectLink).toHaveCount(0);
    await shot("gitlab-paused");
    const paused = await get(ep("todos"));
    await button("Edit project").click();
    await expect(modal).toContainText("Preview · Unavailable");
    await p.getByRole("combobox", { name: "Progress method" }).selectOption("manual");
    await expect(modal).toContainText("removes the selected repository milestone");
    await button("Cancel").click();
    await p.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    const intact = await get(ep("todos"));
    assert.deepEqual(intact.projects, paused.projects);
    assert.deepEqual(intact.history, paused.history);
    const again = (
      await post(ep("connections"), {
        action: "connect",
        config: { ...source.config, id: randomUUID() },
      })
    ).sources[0];
    assert.equal(again.data.gitlabIdentity, source.data.gitlabIdentity);
    await p.reload();
    await ready();
    await button("Review milestone link").click();
    await expect(milestone.locator("option")).toHaveCount(3);
    await expect(milestone.locator("option").nth(1)).toContainText("Saved snapshot");
    await milestone.selectOption({ index: 2 });
    await button("Save project").click();
    await modal.waitFor({ state: "detached" });
    await expect(projectLink).toBeVisible();
    assert.equal((await get(ep("todos"))).projects[0].tracking.github.gitlab.reader, again.config.id);
    console.log(
      "GitLab opt-in, milestone selection, linking, disclosure, accessibility, encrypted backup, pause after restart passed.",
    );
  },
  { env: { NODE_OPTIONS: preload("gitlab-fixture.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
