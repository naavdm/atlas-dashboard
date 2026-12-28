const { run, expect, assert, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(async ({ p, visit, button, label, shot, get, ep, ready, restart }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  await visit("/#projects");
  await button("New project").click();
  const project = "Atlas mock workspace";
  await label("Project name").fill(project);
  await button("Save project").click();
  await expect.poll(async () => (await get(ep("todos"))).projects?.[0]?.name).toBe(project);
  const old = await get(ep("todos"));
  await visit("/#settings");
  await button("Guided setup").click();
  await p.getByRole("button", { name: /Plan my day Tasks/ }).click();
  await button("Continue").click();
  await button("Continue").click();
  const address = p.url();
  await p.getByRole("button", { name: /iCalendar/ }).click();
  await button("Connect or manage a calendar account").click();
  await expect(p.getByRole("dialog", { name: "Calendar accounts" })).toContainText("Outlook Calendar");
  assert.equal(p.url(), address);
  await p.keyboard.press("Escape");
  await p.getByRole("button", { name: /iCalendar/ }).click();
  await p.keyboard.press("Escape");
  await expect(p.getByRole("dialog", { name: "Guided setup" })).toBeVisible();
  await button("Exit setup").click();
  await button("Configure with AI").click();
  await button("Read prompt").click();
  const prompt = await label("Setup prompt").inputValue();
  assert(!prompt.includes(project) && !prompt.includes(old.projects[0].id));
  const proposal = {
    version: 1,
    aims: ["build", "plan"],
    create: {
      tasks: [{ title: "Set launch criteria", today: true }],
      goal: { title: "Check the scope", source: "focus", target: 60 },
    },
  };
  await p.locator("#az-proposal").fill(JSON.stringify(proposal));
  await button("Review plan").click();
  const pick = p.getByRole("combobox", { name: "Assign to" });
  await expect(pick).toHaveValue("");
  await pick.selectOption({ label: project });
  await expect(p.locator(".az-wizard")).toContainText("logged minutes · " + project);
  const audits = {};
  for (const width of [1440, 390, 320]) {
    await p.setViewportSize({ width, height: width > 600 ? 1020 : 795 });
    await pick.evaluate((el) => el.scrollIntoView({ block: "center" }));
    assert(
      await p
        .locator("dialog[open]")
        .last()
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await shot("destination-" + width);
    audits[width] = await check(p);
  }
  await button("Back").click();
  const reply = await p.locator("#az-proposal").inputValue();
  assert(!reply.includes(project) && !reply.includes(old.projects[0].id));
  await button("Review plan").click();
  await expect(pick).toHaveValue(old.projects[0].id);
  await button("Live preview").click();
  await expect(p.locator(".az-grid")).toContainText("Set launch criteria");
  assert.deepEqual((await get(ep("todos"))).items, old.items);
  await button("Back to review").click();
  await button("Finish later").click();
  await button("Save draft and close").click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await restart();
  await visit("/#settings");
  await button("Resume setup").click();
  await expect(pick).toHaveValue(old.projects[0].id);
  await button("Apply changes").click();
  await expect(button("Open Home")).toBeVisible({ timeout: 20000 });
  await button("Open Home").click();
  await ready();
  const tasks = await get(ep("todos"));
  assert.equal(tasks.items[0].project, project);
  assert.deepEqual(tasks.projects, old.projects);
  assert.equal((await get(ep("planner"))).goals[0].data.project, project);
  save("audit.json", audits);
  assert(
    !Object.values(audits)
      .flat()
      .some((e) => ["serious", "critical"].includes(e.impact)),
    JSON.stringify(audits),
  );
  console.log(
    "Review-only project, MCP privacy, nested calendar account chooser, device resume and confirm passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
