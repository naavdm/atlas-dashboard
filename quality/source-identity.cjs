const { run, expect, assert, scratch } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { mkdirSync, writeFileSync, mkdtempSync } = require("node:fs");
const { randomUUID } = require("node:crypto");
const home = mkdtempSync(scratch + "/identity-");
mkdirSync(home + "/.atlas-agents");
const at = new Date(Date.now() - 3 * 86400000).toISOString();
writeFileSync(
  home + "/.atlas-agents/agent.json",
  JSON.stringify({
    version: 1,
    agent: "Archived",
    status: "Available",
    at,
    active: 3,
    jobs: [
      {
        id: "check",
        name: "Daily checks",
        schedule: "Daily",
        enabled: true,
        last: at,
        next: null,
        status: "failed",
      },
    ],
  }),
);
run(
  async ({ p, visit, ep, button, post, get, shot, restart, ready }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const config = {
      id: randomUUID(),
      label: "Example",
      source: "github",
      target: "example/app",
      minutes: 0,
      enabled: true,
    };
    const connect = (cfg) => post(ep("connections"), { action: "connect", config: cfg });
    const source = (await connect(config)).sources[0];
    const item = source.data.items.find((i) => i.kind === "issue");
    assert(item);
    const old = "github:" + item.key.split(".")[0];
    const id = randomUUID();
    await post(ep("todos"), {
      requestId: randomUUID(),
      expectedRevision: 0,
      id,
      action: "create",
      title: "Local title",
      project: "",
      dueDate: null,
      external: { kind: "github", key: old },
    });
    const doc = () => get(ep("todos"));
    await connect({ ...config, id: randomUUID(), source: "agentFeed", target: "agent", label: "Last state" });
    await visit("/#tasks");
    await button("Edit Local title").click();
    const confirm = p.getByRole("checkbox", { name: "Link this exact item when I save" });
    const follow = p.getByRole("checkbox", { name: "Follow title" });
    await expect(confirm).not.toBeChecked();
    await expect(follow).toBeDisabled();
    await confirm.scrollIntoViewIfNeeded();
    await shot("legacy");
    await p.keyboard.press("Escape");
    assert.equal((await doc()).items[0].external.key, old);
    await button("Connected tasks").click();
    await button("Review earlier link").click();
    await confirm.focus();
    await p.keyboard.press("Space");
    await expect(confirm).toBeChecked();
    await expect(follow).toBeDisabled();
    await button("Use source title").click();
    await follow.check();
    for (const width of [320, 390, 768, 1440]) {
      await p.setViewportSize({ width, height: 850 });
      await follow.scrollIntoViewIfNeeded();
      assert(
        await p.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth + 1 &&
            [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1),
        ),
        "overflow at " + width,
      );
      if (width === 390) await shot("mobile");
    }
    assert.deepEqual(
      (await check(p)).filter((v) => ["critical", "serious"].includes(v.impact)),
      [],
    );
    await button("Save changes").click();
    await expect.poll(async () => (await doc()).items[0].external.key).toBe("github:" + item.key);
    assert.deepEqual((await doc()).items[0].follow, { sourceId: config.id, fields: ["title"] });
    await visit("/#agents");
    await p.getByText(/Current activity unknown/).waitFor();
    await expect(p.getByText(/3 active agents/)).toHaveCount(0);
    await button("Schedules").click();
    await expect(p.locator(".st-job").first()).toContainText("Source unavailable");
    await button("Active").click();
    await expect(p.locator(".st-job")).toHaveCount(0);
    await button("Needs attention").click();
    await expect(p.locator(".st-job")).toHaveCount(0);
    await button("All").click();
    await shot("stale");
    await restart();
    await post(ep("connections"), { action: "remove", id: config.id });
    const newConfig = { ...config, id: randomUUID() };
    await connect(newConfig);
    await p.reload();
    await ready();
    assert.equal((await doc()).items[0].external.key, "github:" + item.key);
    await visit("/#tasks");
    await button("Edit " + item.title).click();
    await expect(follow).toBeChecked();
    await confirm.check();
    await expect(follow).not.toBeChecked();
    await follow.check();
    await confirm.uncheck();
    await expect(follow).toBeChecked();
    await confirm.check();
    await expect(follow).not.toBeChecked();
    await follow.check();
    await button("Save changes").click();
    await expect.poll(async () => (await doc()).items[0].follow?.sourceId).toBe(newConfig.id);
    console.log(
      "Legacy link review, keyboard confirmation, 320–1440px, stale source controls and restart passed",
    );
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
