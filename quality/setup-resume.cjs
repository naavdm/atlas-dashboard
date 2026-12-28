const { run, expect, assert, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const start = (p, name) => p.getByRole("button", { name });
const wizard = (p) => p.getByRole("dialog", { name: /^Guided setup$|^AI setup$/ });
const title = "Ride a red balloon";
const omitted = "Never save this task";
const audits = {};
async function inspect(p, shot, name) {
  await p.evaluate(() => document.fonts.ready);
  const el = p.locator("dialog[open]").last();
  assert(await el.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
  audits[name] = await check(p);
  assert(!audits[name].some((v) => ["serious", "critical"].includes(v.impact)), JSON.stringify(audits[name]));
  await shot(name);
}
async function guided({ p, visit, ready, button, label, shot, get, restart }) {
  await p.addInitScript({ path: require.resolve("axe-core") });
  await visit();
  await start(p, /Guide me through setup/).click();
  await ready();
  await expect(wizard(p)).toBeVisible();
  const id = (await get("/api/companies"))[0].id;
  const todos = "/api/workspace/atlas/owner/todos/" + id;
  await start(p, /Build projects/).click();
  await button("Continue").click();
  await start(p, /By hand/).click();
  await button("Review Home").click();
  await start(p, /Add a project and tasks/).click();
  await label("Task 1").fill(title);
  await button("Review records").click();
  await expect(wizard(p)).toContainText(title);
  const local = () => p.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  assert(!(await local()).includes(title));
  await p.keyboard.press("Escape");
  await expect(button("Keep editing")).toBeFocused();
  await inspect(p, shot, "finish-later");
  await p.keyboard.press("Escape");
  await expect(wizard(p)).toContainText(title);
  await button("Start over").click();
  await button("Keep editing").click();
  await expect(wizard(p)).toContainText(title);
  await button("Finish later").click();
  await p.setViewportSize({ width: 320, height: 575 });
  await inspect(p, shot, "finish-later-320");
  await button("Save draft and close").click();
  await expect(wizard(p)).toHaveCount(0);
  assert((await local()).includes(title));
  assert.equal((await get(todos)).items.length, 0);
  await restart();
  await visit("/#settings");
  await button("Resume setup").click();
  await expect(wizard(p)).toContainText(title);
  await button("Finish later").click();
  await button("Leave without saving").click();
  await p.getByText("Workspace storage", { exact: true }).click();
  await p.getByText("Data on this device", { exact: true }).click();
  await button("Clear saved setup draft").click();
  await button("Cancel").click();
  assert((await local()).includes(title));
  await button("Clear saved setup draft").click();
  await button("Clear data").click();
  assert(!(await local()).includes(title));
  await button("Clear setup choices").click();
  await button("Clear data").click();
  await expect(button("Guided setup")).toBeVisible();
  assert.equal((await get(todos)).items.length, 0);
}
async function assistant({ p, visit, ready, button, get, shot, restart }) {
  await p.addInitScript({ path: require.resolve("axe-core") });
  await visit();
  await start(p, /Set up Atlas with AI/).click();
  await ready();
  await expect(wizard(p)).toBeVisible();
  const id = (await get("/api/companies"))[0].id;
  const todos = "/api/workspace/atlas/owner/todos/" + id;
  const reply = {
    version: 1,
    aims: ["plan"],
    create: { tasks: [{ title, today: true }, { title: omitted }] },
  };
  const local = () => p.evaluate(() => JSON.stringify(localStorage));
  await p.locator("#az-proposal").fill(JSON.stringify(reply));
  await button("Finish later").click();
  await expect(button("Save draft and close")).toHaveCount(0);
  await button("Keep editing").click();
  await button("Review plan").click();
  const second = p.getByRole("checkbox", { name: new RegExp(omitted) });
  await second.uncheck();
  await button("Back").click();
  await button("Review plan").click();
  await expect(second).not.toBeChecked();
  await button("Finish later").click();
  assert(!(await local()).includes(title));
  await button("Save draft and close").click();
  assert((await local()).includes(title));
  assert(!(await local()).includes(omitted));
  assert.equal((await get(todos)).items.length, 0);
  await restart();
  await visit("/#settings");
  await button("Resume setup").click();
  await expect(wizard(p)).toContainText(title);
  await expect(wizard(p)).not.toContainText(omitted);
  await inspect(p, shot, "review-saved-plan");
  await button("Apply changes").click();
  // Completion includes the pre-setup recovery copy and durable paired write.
  await expect(button("Open Home")).toBeVisible({timeout:20000});
  await button("Open Home").click();
  assert(!(await local()).includes(title));
  const result = await get(todos);
  assert.deepEqual(
    result.items.map((t) => t.title),
    [title],
  );
}
(async () => {
  await run(guided, { empty: true });
  await run(assistant, { empty: true });
  save("audit.json", audits);
  console.log("Explicit resume, privacy, settings deletion, navigation and selective AI review passed");
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
