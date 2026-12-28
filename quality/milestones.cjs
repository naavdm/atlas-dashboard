const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, label, post, ep, get, ready, restart, shot }) => {
  const publicRepo = {
    id: id(),
    label: "Repository",
    source: "github",
    target: "microsoft/vscode",
    minutes: 0,
    enabled: true,
  };
  const source = (await post(ep("connections"), { action: "connect", config: publicRepo })).sources[0];
  assert(source.data && !source.error, source.error);
  const list = source.data.milestones;
  const milestone = list.find((m) => m.closed > 0 && m.open > 0) || list.find((m) => m.closed + m.open > 0);
  assert(milestone, "Repository returned no milestone with counts. " + source.data.warnings);
  await visit("/#projects");
  await button("New project").click();
  await label("Project name").fill("Test project");
  await p.getByRole("combobox", { name: "Progress method" }).selectOption("github");
  await p
    .getByRole("combobox", { name: "Connected milestone" })
    .selectOption(publicRepo.target + "#" + milestone.number + "." + milestone.identity);
  await button("Save project").click();
  const expected = Math.round((100 * milestone.closed) / (milestone.closed + milestone.open));
  await p
    .getByText(expected + "%", { exact: true })
    .first()
    .waitFor();
  const result = await get(ep("todos"));
  assert.equal(result.history[0].percent, expected);
  await post(ep("connections"), { action: "remove", id: source.config.id });
  await restart();
  await p.reload();
  await ready();
  await p
    .getByText(expected + "%", { exact: true })
    .first()
    .waitFor();
  await p.getByText(/Saved snapshot/).waitFor();
  console.log(
    "GitHub milestone evidence, open/closed ratio, retained snapshot and origin verified",
    list.length,
    "milestones",
    source.data.items.filter((i) => i.kind === "commit").length,
    "commits",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
