const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
run(
  async ({ p, visit, button, label, shot, post, ep, get, ready, restart }) => {
    await visit("/#integrations");
    const cases = {
      Trello: { "Board ID or short link code": "BoardV11", "Trello app key": "local_fixture_key" },
      "Jira Cloud": { "Cloud ID": id() },
      Notion: {
        "Data source ID": id().replaceAll("-", ""),
        "Due date property": "Date",
        "Completion checkbox property": "Done",
      },
      "Google Tasks": {},
      "Microsoft To Do": {},
      Todoist: {},
      Asana: { "Numeric project ID": "123" },
      Linear: {},
      ClickUp: { "Numeric list ID": "123" },
      OpenRouter: {},
      "Bitbucket Cloud": { "Workspace/repository": "test/atlas" },
      GitLab: { "Group/project": "test/atlas" },
    };
    const token = "local_fixture_secret";
    for (const [name, fields] of Object.entries(cases)) {
      await button("Connect " + name).click();
      if (["Google Tasks","Microsoft To Do"].includes(name)) await button("Use an access token").click();
      for (const [key, value] of Object.entries(fields)) await label(key).fill(value);
      if (!["GitLab", "Bitbucket Cloud"].includes(name)) await label("API token").fill(token);
      await button("Connect and check").click();
      await button("Manage " + name)
        .first()
        .waitFor();
    }
    const sources = await get(ep("connections"));
    assert(!JSON.stringify(sources).includes(token));
    for (const s of sources.sources) assert(!s.error, s.config.source + " " + s.error);
    const go = async (name) => p.getByRole("link", { name, exact: true }).click();
    await go("Tasks");
    await label("More task views").selectOption("connected");
    await expect(button("Copy to Tasks")).toHaveCount(11);
    await p.getByText("Notion check", { exact: true }).waitFor();
    await p.getByText("Todoist check", { exact: true }).waitFor();
    await shot("connected-tasks");
    await p
      .locator(".st-row")
      .filter({ hasText: "Notion check" })
      .getByRole("button", { name: "Copy to Tasks" })
      .click();
    await button("Create task").click();
    await p.getByText("Copied", { exact: true }).waitFor();
    assert.equal((await get(ep("todos"))).items[0].dueDate, "2026-12-16");
    await restart();
    await visit("/#integrations");
    await expect(button("Reconnect")).toHaveCount(10);
    await button("Manage Todoist").click();
    await label("API token").fill(token);
    await p.getByRole("dialog").getByRole("button", { name: "Reconnect", exact: true }).click();
    await expect(button("Reconnect")).toHaveCount(9);
    console.log(
      "12 provider connection forms, 11 task sources, mapped date copy and credential re-entry on restart passed with isolated fixtures",
    );
  },
  { env: { NODE_OPTIONS: require("./harness.cjs").preload("providers.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
