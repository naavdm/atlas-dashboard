const { run, assert, expect, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { createHash } = require("node:crypto");
run(
  async ({ p, visit, ready, button, label, get, restart, shot }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const path = "/work/secret-directory/app";
    const alias = "Side project";
    const repo = "github.com/visible-owner/atlas-test";
    const requests = [];
    p.on("request", (r) => requests.push([r.url(), r.postData()]));
    await visit();
    await p.getByRole("button", { name: /Set up Atlas with AI/ }).click();
    await expect(p.locator("#az-proposal")).toBeVisible();
    await ready();
    const id = (await get("/api/companies"))[0].id;
    const resource = (kind) => "/api/workspace/atlas/owner/" + kind + "/" + id;
    const plan = {
      version: 1,
      aims: ["build", "plan"],
      create: { project: { name: "Field notes" }, tasks: [{ title: "Check a delivery", today: true }] },
    };
    const proposal = p.locator("#az-proposal");
    const wizard = p.locator(".az-wizard");
    await proposal.fill(JSON.stringify(plan));
    await button("Review plan").click();
    await button("Edit records").click();
    await button("Link a repository or folder").click();
    const nested = p.getByRole("dialog", { name: "Link your project" });
    await expect(nested).toBeVisible();
    await expect(label("Project name")).toHaveValue("Field notes");
    await label("Repository URL").fill("https://example.invalid/team/project");
    await button("Use in draft").click();
    await expect(nested).toContainText("without credentials");
    await label("Repository URL").fill("https://" + repo + ".git");
    await button("Use in draft").click();
    await expect(nested).toHaveCount(0);
    await button("Review records").click();
    await expect(wizard).toContainText(repo);
    await button("Back").click();
    assert(!(await proposal.inputValue()).includes("github"));
    await button("Review plan").click();
    await expect(wizard).toContainText(repo);
    const box = wizard.getByRole("checkbox", { name: /Field notes Project/ }).first();
    await box.uncheck();
    await expect(wizard).not.toContainText(repo);
    await box.check();
    await expect(wizard).toContainText(repo);
    await button("Edit records").click();
    await button("Change link").click();
    await button("Local directory").click();
    const location = label("Local directory");
    await location.fill(path);
    await label("Directory label").fill(alias);
    const audits = {};
    await p.setViewportSize({ width: 320, height: 710 });
    await label("Directory label").scrollIntoViewIfNeeded();
    audits.folder = await check(p);
    await shot("folder");
    await button("Use in draft").click();
    await button("Review records").click();
    await expect(wizard).toContainText(alias);
    await expect(wizard).not.toContainText(repo);
    await wizard.getByText("Field notes", { exact: false }).first().scrollIntoViewIfNeeded();
    await shot("link-review");
    audits.review = await check(p);
    await button("Live preview").click();
    await expect(p.locator(".az-grid")).toContainText("Check a delivery");
    await button("Back to review").click();
    assert.equal((await get(resource("todos"))).projects?.length || 0, 0);
    await button("Finish later").click();
    await button("Save draft and close").click();
    await expect(p.getByRole("dialog")).toHaveCount(0);
    const saved = await p.evaluate(() => JSON.stringify(localStorage));
    assert(!saved.includes(path));
    assert(!saved.includes(repo));
    assert(saved.includes(alias));
    await restart();
    await visit("/#settings");
    await button("Resume setup").click();
    await expect(wizard).toContainText(alias);
    await button("Apply changes").click();
    await expect(button("Open Home")).toBeVisible({ timeout: 20000 });
    await button("Open Home").click();
    await ready();
    const records = await get(resource("todos"));
    assert.equal(records.projects.length, 1);
    assert.equal(records.items[0].project, "Field notes");
    const [{ key, label: title }] = records.projects[0].directories;
    assert.equal(key, createHash("sha256").update(path).digest("hex"));
    assert.equal(title, alias);
    assert.equal((await get(resource("connections"))).sources.length, 0);
    assert(!JSON.stringify(requests).includes(path));
    assert(!requests.some(([url]) => url.includes("github.com")));
    assert(!JSON.stringify(records).includes(path));
    save("audit.json", audits);
    for (const list of Object.values(audits))
      assert.deepEqual(
        list.filter((v) => ["serious", "critical"].includes(v.impact)),
        [],
      );
    console.log(
      "Review, exclude, replace a project link, owner-only resume and atomic apply. No path in requests, storage, task file or assistant text.",
    );
  },
  { empty: true },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
