const { run, expect, assert } = require("./harness.cjs");
const { writeFile, readFile } = require("node:fs/promises");
const { join } = require("node:path");
const { check } = require("./audit.cjs");

run(async ({ p, root, companyId, post, get, ep, visit, button, label, restart, ready, shot }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const settings = "/#settings/backups";
  const policy = p.getByRole("combobox", { name: "Connections and calendars", exact: true });
  const endpoint = (kind, id) => ep(kind).replace(companyId, id);
  const reviewPoint = async (name) => {
    await p
      .locator(".st-points .st-row")
      .filter({ hasText: name })
      .getByRole("button", { name: "Restore", exact: true })
      .click();
    await expect(policy).toHaveValue("paused");
  };
  const submit = async () => {
    await Promise.all([p.waitForEvent("load"), button("Restore workspace").click()]);
    await ready();
    return (await get("/api/companies"))[0].id;
  };
  const checkChoice = async (box, choice, tag) => {
    await box.check();
    await expect(button("Restore workspace")).toBeEnabled();
    await policy.selectOption(choice);
    await expect(box).not.toBeChecked();
    await expect(button("Restore workspace")).toBeDisabled();
    await expect(policy).toHaveValue(choice);
    await policy.focus();
    await shot(tag);
    assert.deepEqual(
      (await check(p)).filter((e) => ["critical", "serious"].includes(e.impact)),
      [],
    );
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };
  const dir = join(root, companyId);
  await post(ep("todos"), {
    action: "create",
    title: "Launch checklist",
    project: "",
    dueDate: null,
    id: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
  });
  const stored = {
    version: 1,
    entries: [
      {
        auth: false,
        config: {
          id: crypto.randomUUID(),
          label: "Example",
          source: "github",
          target: "test/repo",
          enabled: true,
          minutes: 60,
        },
      },
    ],
    audit: [],
  };
  const source = {
    id: crypto.randomUUID(),
    provider: "ics",
    source: "https://example.invalid/schedule.ics",
    name: "Events",
    color: "mint",
    checked: 0,
    refreshed: 0,
    visible: true,
    events: [],
    failed: false,
  };
  const write = async (entries, calendars) => {
    await writeFile(join(dir, "connections.json"), JSON.stringify({ ...stored, entries }));
    await writeFile(join(dir, "calendars.json"), JSON.stringify({ version: 1, calendars, audit: [] }));
  };
  // Only test files in the harness's synthetic profile. Never start the live
  // editor with an active connection or contact a remote service.
  await write(stored.entries, [source]);
  const point = await post(ep("recovery"), { action: "snapshot", label: "Connected setup" });
  await write([], []);
  await restart();
  const external = [];
  p.on("request", (r) => {
    if (r.method() === "POST" && /\/(calendars|connections)\//.test(r.url()))
      external.push("unexpected refresh");
  });
  await visit(settings);
  await reviewPoint("Connected setup");
  const approve = label("I’m ready to switch workspaces");
  await checkChoice(approve, "saved", "restore-schedules");
  await expect(p.getByText(/start checking again/)).toBeVisible();
  await button("Close dialog").click();
  await p.setViewportSize({ width: 390, height: 844 });
  await reviewPoint("Connected setup");
  await expect(approve).not.toBeChecked();
  await checkChoice(approve, "exclude", "omit-private-sources");
  await policy.selectOption("paused");
  await approve.check();
  const paused = await submit();
  assert.notEqual(paused, companyId);
  assert.equal((await get(endpoint("connections", paused))).sources[0].config.enabled, false);
  assert.equal((await get(endpoint("calendars", paused)))[0].visible, false);
  await visit("/");
  await expect(p.getByText("Launch checklist", { exact: true }).first()).toBeVisible();
  assert.deepEqual(external, []);
  await writeFile(join(root, paused, "layouts.json"), "invalid synthetic data");
  await restart();
  await visit("/");
  await p.getByRole("combobox", { name: "Restore from", exact: true }).selectOption(point.id);
  await expect(policy).toHaveValue("paused");
  const startup = label("Open this backup as a new copy");
  await p.setViewportSize({ width: 320, height: 640 });
  await checkChoice(startup, "exclude", "startup-sources");
  await startup.check();
  const clean = await submit();
  assert.notEqual(clean, paused);
  await restart();
  await p.reload();
  await ready();
  assert.equal((await get(endpoint("todos", clean))).items[0].title, "Launch checklist");
  assert.deepEqual((await get(endpoint("connections", clean))).sources, []);
  assert.deepEqual(await get(endpoint("calendars", clean)), []);
  assert.equal(
    JSON.parse(await readFile(join(root, "recovery", point.id, "connections.json"), "utf8")).entries[0].config
      .enabled,
    true,
  );
  assert.deepEqual(external, []);
  console.log(
    "Paused by default. Consent reset, exclusion on startup, the retained task, original reader and no scheduled request confirmed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
