const { run, expect, assert, preload, scratch } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { join } = require("node:path");
const { readFileSync, writeFileSync } = require("node:fs");
const fixture = join(scratch, "todoist-state");
const stage = (value) => writeFileSync(fixture, value);
const requests = () => readFileSync(fixture + ".requests", "utf8");
stage("open");
run(
  async ({ p, visit, button, label, shot, get, ep, post, restart }) => {
    const config = {
      id: crypto.randomUUID(),
      source: "todoist",
      label: "Personal account",
      target: "",
      enabled: true,
      minutes: 0,
    };
    const link = () => post(ep("connections"), { action: "connect", config, token: "isolated-session" });
    const dialog = p.getByRole("dialog");
    const task = "Review release notes";
    const review = button("Review Todoist task " + task);
    const close = async () => {
      await p.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
    };
    const lookup = button("Check completion");
    const destination = p.getByRole("link", { name: "Open task in Todoist" });
    const scan = async () => {
      assert(await dialog.evaluate((el) => el.clientWidth >= el.scrollWidth - 1));
      assert.deepEqual(
        (await check(p)).filter((v) => ["serious", "critical"].includes(v.impact)),
        [],
      );
    };
    const attempts = [];
    await p.context().route("https://app.todoist.com/**", async (route) => {
      const req = route.request();
      attempts.push({ method: req.method(), url: req.url(), referrer: req.headers().referer });
      await route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<p>Synthetic task destination</p>",
      });
    });
    await p.addInitScript({ path: require.resolve("axe-core") });
    await link();
    await visit("/#tasks/connected");
    await button("Copy to Tasks").click();
    await button("Create task").click();
    await button("Open copy").waitFor();
    await expect(review).toHaveCount(0);
    await visit("/#home");
    const before = requests();
    await p.getByRole("checkbox", { name: task, exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async () => !!(await get(ep("todos"))).items[0].completedAt).toBe(true);
    assert.equal(requests(), before);
    await visit("/#tasks/connected");
    await review.focus();
    await p.keyboard.press("Enter");
    await expect(destination).toHaveAttribute("href", "https://app.todoist.com/app/task/6XGgmFVcrG5RRjVr");
    await expect(dialog).toContainText("Done in Atlas");
    await expect(dialog).toContainText("Open in Todoist · Aurora");
    await expect(dialog).toContainText("Personal account");
    await expect(lookup).toHaveCount(0);
    assert(!requests().includes("by_completion_date"));
    await scan();
    await shot("review");
    await button("Todoist settings").click();
    await label("Check recent completions").check();
    await button("Save changes").click();
    await dialog.waitFor({ state: "hidden" });
    await visit("/#tasks/connected");
    await p.setViewportSize({ width: 320, height: 680 });
    await review.click();
    await destination.waitFor();
    await scan();
    await shot("phone-review");
    const popup = p.context().waitForEvent("page");
    await destination.click();
    const external = await popup;
    await external.getByText("Synthetic task destination").waitFor();
    assert.deepEqual(attempts, [
      { method: "GET", url: "https://app.todoist.com/app/task/6XGgmFVcrG5RRjVr", referrer: undefined },
    ]);
    await external.close();
    await expect(destination).toHaveCount(0);
    await expect(dialog).toContainText("Finish in Todoist");
    for (const [state, note] of [
      ["missing", "No matching completion"],
      ["moved", "section or parent changed"],
      ["changed", "changed after you copied"],
      ["offline", "Couldn’t verify a fresh Todoist reading"],
      ["closed", "Done in Todoist"],
    ]) {
      stage(state);
      await lookup.click();
      await expect(dialog).toContainText(note);
      await expect(dialog).not.toContainText("private-response");
      await expect(destination).toHaveCount(0);
    }
    await scan();
    await shot("phone-confirmed");
    await close();
    const tasks = await get(ep("todos"));
    assert.equal(tasks.revision, 2);
    assert(tasks.items[0].completedAt);
    assert(!/isolated-session|private-response/.test(JSON.stringify(tasks)));
    await restart();
    await p.reload();
    await expect(p.locator(".st-todoist-review")).toContainText("Reconnect Todoist");
    await expect(review).toHaveCount(0);
    assert.deepEqual(await get(ep("todos")), tasks);
    assert(
      requests()
        .trim()
        .split("\n")
        .every((r) => /^GET \/api\/v1\/(tasks|projects|tasks\/completed\/by_completion_date)$/.test(r)),
    );
    console.log(
      "Read-only Todoist handoff, isolated link destination, no Home side effect, opt-in and verified completion, offline, moved, changed, privacy, 320px and restart checks passed.",
    );
  },
  { env: { NODE_OPTIONS: preload("todoist-review.mjs"), ATLAS_QA_TODOIST: fixture } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
