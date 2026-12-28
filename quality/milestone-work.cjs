// Synthetic projects only. No account or network is required for this flow.
const { run, save, expect, assert } = require("./harness.cjs");
const { desktopSizes } = require("./review-screens.cjs");
const { randomUUID: id } = require("node:crypto");
const { check } = require("./audit.cjs");
run(async ({ p, visit, button, shot, companyId, get, ep, post, restart }) => {
  await p.context().addInitScript({ path: require.resolve("axe-core") });
  const now = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });
  const day = (n) => new Date(Date.parse(now) + n * 86400000).toISOString().slice(0, 10);
  let state = await get(ep("todos"));
  const send = async (action, body, kind = "todos") =>
    (state = await post(ep(kind), { expectedRevision: state.revision, requestId: id(), action, ...body }));
  const project = {
    name: "Orbit",
    release: "Desktop beta",
    target: day(9),
    color: "mint",
    cover: null,
    repository: "",
    links: [],
    milestones: [
      { title: "Local storage", done: true },
      { title: "Desktop release", date: day(3), done: false, weight: 3 },
      { title: "Launch", done: false, weight: 2 },
    ],
    tracking: { method: "weighted" },
  };
  await send("saveProject", { previous: null, project }, "projects");
  const names = [
    "Verify offline recovery",
    "Test the Linux package",
    "Sign Windows build",
    "Run installer smoke test",
    "Draft release notes",
    "Publish migration guide",
    "Record demo",
  ];
  const ids = names.map(() => id());
  for (const [i, title] of names.entries()) {
    await send("create", {
      id: ids[i],
      title,
      project: "Orbit",
      dueDate: day(i),
      meta: { depends: i === 3 ? [ids[2]] : [] },
    });
    if (i < 2) await send("complete", { id: ids[i], done: true });
  }
  await p.setViewportSize({ width: 1850, height: 896 });
  await visit("/#projects/Orbit");
  const modal = p.getByRole("dialog", { name: "Milestone · Desktop release" });
  const open = (action) => button(action + " · Desktop release").click();
  const toggle = (title) => p.getByRole("checkbox", { name: title, exact: true }).click();
  const choose = (mode) => modal.getByRole("combobox", { name: "Completion" }).selectOption(mode);
  await open("Link tasks");
  await expect(button("Save links")).toBeDisabled();
  await modal.getByRole("searchbox").fill("Linux");
  await expect(modal.locator(".mw-add")).toHaveCount(1);
  await button("Link " + names[1]).click();
  await expect(modal.getByRole("status")).toContainText("17% → 67%");
  for (const i of [0, 2, 3]) await button("Link " + names[i]).click();
  await expect(modal).toContainText("Blocked by Sign Windows build");
  await choose("review");
  await button("Unlink " + names[1]).click();
  await button("Link " + names[1]).click();
  const revision = state.revision;
  const path = "**" + ep("projects");
  await p.route(path, (r) => r.fulfill({ status: 503, json: { error: "Offline" } }));
  await button("Save links").click();
  await expect(modal.getByRole("alert")).toBeVisible();
  assert.equal((await get(ep("todos"))).revision, revision);
  await p.unroute(path);
  await button("Save links").click();
  await expect(modal).toHaveCount(0);
  await restart();
  await p.goto("about:blank");
  await visit("/#projects/Orbit");
  await p.evaluate(() => document.fonts.ready);
  const elapsed = await button("Manage tasks · Desktop release").evaluate(async (el) => {
    const start = performance.now();
    el.click();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return performance.now() - start;
  });
  await expect(modal).toContainText("50%");
  const sizes = {};
  for (const [width, height] of desktopSizes) {
    await p.setViewportSize({ width, height });
    sizes[width] = await modal.evaluate((d) => ({
      width: d.clientWidth,
      height: d.clientHeight,
      content: d.scrollHeight,
      searchGap: (() => {
        const input = d.querySelector(".mw-search input");
        const icon = d.querySelector(".mw-search svg");
        return (
          input.getBoundingClientRect().left +
          parseFloat(getComputedStyle(input).paddingLeft) -
          icon.getBoundingClientRect().right
        );
      })(),
      overflow: [d, ...d.querySelectorAll(".mw-columns,.mw-summary,.mw-item,.mw-settings,button")]
        .filter((n) => n.scrollWidth > n.clientWidth + 2)
        .map((n) => n.className),
    }));
    save("sizes.json", { sizes, elapsed });
    if (width !== 1920) await shot(width === 2515 ? "monitor" : width === 1850 ? "tv" : "laptop");
  }
  await p.setViewportSize({ width: 1850, height: 896 });
  const audit = await check(p);
  save("audit.json", audit);
  assert.deepEqual(audit, []);
  for (const box of Object.values(sizes)) {
    assert.deepEqual(box.overflow, []);
    assert(box.width > 850);
    assert(box.searchGap >= 4);
    assert(box.content <= box.height + 2);
  }
  await p.keyboard.press("Escape");
  await button("Link tasks · Launch").click();
  await expect(button(names[2] + " · Linked to Desktop release")).toBeDisabled();
  await p.keyboard.press("Escape");
  for (const i of [2, 3]) {
    await toggle(names[i]);
    await expect(p.getByRole("checkbox", { name: names[i], exact: true })).toBeChecked();
  }
  await expect(button("Next · Sign off · Desktop release")).toBeVisible();
  await open("Sign off");
  await expect(modal.getByRole("status")).toContainText("17% → 67%");
  await shot("review");
  await modal.getByRole("button", { name: "Sign off", exact: true }).click();
  await expect(modal).toHaveCount(0);
  assert.equal((await get(ep("todos"))).projects[0].milestones[1].done, true);
  await toggle(names[3]);
  await open("Manage tasks");
  await choose("automatic");
  await button("Save links").click();
  await expect(modal).toHaveCount(0);
  await toggle(names[3]);
  await expect(p.locator(".mw-step").nth(1).getByRole("checkbox")).toBeChecked();
  await open("Manage tasks");
  await choose("manual");
  await button("Return to manual").click();
  await expect(modal).toHaveCount(0);
  state = await get(ep("todos"));
  assert.equal(state.projects[0].milestones[1].work, undefined);
  assert.equal(state.items.length, 7);
  await p.evaluate(
    (id) => localStorage.setItem("atlas.studio.v1:" + id, JSON.stringify({ theme: "ion" })),
    companyId,
  );
  await p.reload();
  await open("Link tasks");
  await button("Link " + names[0]).click();
  await shot("ion");
  const ion = await check(p);
  save("ion-axe.json", ion);
  assert.deepEqual(ion, []);
  await p.setViewportSize({ width: 344, height: 720 });
  assert(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
  await p.setViewportSize({ width: 1850, height: 896 });
  if (p.context().browser().browserType().name() === "firefox") {
    await p.emulateMedia({ reducedMotion: "no-preference" });
    const add = button("Link " + names[1]);
    await add.hover();
    await p.mouse.down();
    const press = await add.evaluate(async (n) => {
      getComputedStyle(n).transform;
      for (const a of n.getAnimations()) a.updatePlaybackRate(0.1);
      await new Promise((r) => setTimeout(r, 220));
      return getComputedStyle(n).transform;
    });
    await p.mouse.move(2, 2);
    await p.mouse.up();
    save("press.json", { press });
    assert.notEqual(press, "none");
  }
  await send("create", { id: id(), title: "Outside edit", dueDate: null, project: "Orbit" });
  await button("Save links").click();
  await expect(modal.getByRole("alert")).toBeVisible();
  await expect(button("Save links")).toBeDisabled();
  assert.equal((await get(ep("todos"))).revision, state.revision);
  console.log(
    "Task picker, scoped links, offline retry, restart, sign-off, automatic reopening, unlink, stale save, desktop layouts, motion and accessibility passed.",
  );
});
