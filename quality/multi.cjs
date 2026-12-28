const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, label, post, ep, get, ready, restart }) => {
  const publicRepo = {
    id: id(),
    label: "Example",
    source: "github",
    target: "octocat/Hello-World",
    minutes: 0,
    enabled: true,
  };
  const source = (await post(ep("connections"), { action: "connect", config: publicRepo })).sources[0];
  assert(source.data && !source.error, source.error);
  const reference = source.data.items
    .filter((i) => i.kind === "review" || i.kind === "issue")
    .map((i) => i.title);
  await visit("/#tasks");
  await button("Connected tasks").click();
  const modal = p.getByRole("dialog", { name: "Connected tasks" });
  await button("Select multiple").click();
  const choices = modal.getByRole("checkbox", { name: /^Select / });
  for (let i = 0; i < 3; i++) await choices.nth(i).check();
  await label("Local project override").fill("Triage");
  await button("Copy 3 to Tasks").click();
  await p.getByText("3 copied to Tasks.", { exact: true }).waitFor();
  const data = await get(ep("todos"));
  assert.equal(data.items.length, 3);
  assert(data.items.every((t) => reference.includes(t.title) && t.project === "Triage"));
  await button("Review differences").first().click();
  await button("Use source project").click();
  await button("Save changes").click();
  await button("Open copy").first().waitFor();
  await restart();
  await p.reload();
  await ready();
  const { items } = await get(ep("todos"));
  assert.equal(items.length, 3);
  assert.equal(items.filter((t) => t.project === "Triage").length, 2);
  console.log("GitHub multi-import, manual field review, keeping local edits, restart passed");
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
