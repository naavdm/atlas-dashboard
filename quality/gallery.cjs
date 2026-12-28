// Capture the README from disposable demo workspaces. No out-of-app editing,
// account, network reader, machine identifier or personal profile is needed.
const { run, expect, assert } = require("./harness.cjs");
const { populate } = require("./populated.cjs");
const forecastProfile = require("./forecast-profile.cjs");
// Two complete periods let the screenshot show how comparison coverage works.
// Each field is an example, including recorded costs and quota. Only this test
// passes this fixture to populate. It never writes to the user’s workspace.
function months({ usage }) {
  const prior = usage.slice(0, 30 * 3);
  const day = 86400000;
  for (const [i, record] of prior.entries()) {
    const data = record.data;
    const project = i % 3;
    const k = Math.floor(i / 3);
    const volume = [32500, 17500, 9800][project] * (1 + ((k * 13 + project * 5) % 17) / 10);
    const jump = k === 4 || k === 17 || k === 25;
    data.input = Math.round(volume * (jump ? 2 : 1));
    data.output = Math.ceil(data.input / 8);
    if (!project) {
      data.kind = "billed";
      data.cost = Math.round(data.input / 750) / 100;
    }
  }
  usage.length = prior.length;
  for (const [i, record] of prior.entries()) {
    const old = structuredClone(record);
    old.data.id = crypto.randomUUID();
    old.data.session = "previous-" + i;
    old.created = old.modified = old.data.at = new Date(Date.parse(old.data.at) - 30 * day).toISOString();
    old.data.input = Math.ceil(old.data.input * [0.61, 1.15, 0.84][i % 3]);
    if (old.data.kind === "billed") old.data.cost = Math.round(old.data.input / 750) / 100;
    usage.push(old);
  }
}
const options = { starter: "developer", name: "Demo workspace", viewport: { width: 1920, height: 1080 } };
async function frame({ p, shot }, name) {
  await p.evaluate(() => document.fonts.ready);
  await p.mouse.move(1, 1);
  await p.waitForTimeout(380);
  assert(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
  await shot(name);
}
async function denyOutside({ p, url }) {
  await p.context().route("**/*", (route) => {
    const dest = new URL(route.request().url());
    return dest.origin === url || ["data:", "blob:"].includes(dest.protocol)
      ? route.continue()
      : route.abort();
  });
}

(async () => {
  await run(async (ctx) => {
    await denyOutside(ctx);
    const { p, ep, visit, button } = ctx;
    // Keep host metrics out of the documentation, including the status card.
    const gb = 1024 ** 3;
    await p.route("**" + ep("system"), (r) =>
      r.fulfill({
        json: {
          preview: false,
          platform: "linux",
          cpus: 8,
          uptime: 7200,
          memory: 32 * gb,
          free: 20 * gb,
          disk: 512 * gb,
          available: 234 * gb,
          rss: 120 * 1024 ** 2,
          cpu: 17,
          at: Date.now(),
        },
      }),
    );
    await populate(ctx, months);
    await expect(p.locator(".atlas-home")).toContainText("234.0 GB");
    await expect(p.locator(".atlas-home")).toContainText("63%");
    await expect(p.locator(".pr-cards article")).toHaveCount(4);
    await expect(p.locator(".ac-insight .ac-fact").first()).toBeVisible();
    await frame(ctx, "full-dashboard");
    await p.setViewportSize({ width: 1640, height: 1040 });
    await visit("/#usage");
    await expect(button("Explain totals")).toBeVisible();
    await expect(p.getByText("Recorded spend", { exact: true }).first()).toBeVisible();
    await frame(ctx, "overview");
    await button("Explain totals").click();
    await expect(p.locator(".us-controls")).toBeVisible();
    await frame(ctx, "totals");
    await visit("/#projects");
    await expect(button("New project")).toBeVisible();
    await frame(ctx, "projects");
  }, options);
  await run(
    async (ctx) => {
      await denyOutside(ctx);
      await forecastProfile(ctx);
      await ctx.visit("/#projects/Orbit");
      await ctx.button("Forecast").click();
      await expect(ctx.button("Schedule work")).toBeVisible();
      await frame(ctx, "forecast");
      await ctx.button("Schedule work").click();
      await expect(ctx.p.locator(".pf-session").first()).toBeVisible();
      await frame(ctx, "schedule");
    },
    { ...options, viewport: { width: 1500, height: 1040 } },
  );
  await run(
    async (ctx) => {
      await denyOutside(ctx);
      const { p, visit, label } = ctx;
      await visit("/");
      const start = p.getByRole("button", { name: /^Plan my first day/ });
      await expect(start).toBeVisible();
      await frame(ctx, "welcome");
      await start.click();
      await label("Project name").fill("Orbit SDK");
      await label("Task 1").fill("Review the caching changes");
      await label("Estimate for task 1 in minutes").fill("45");
      await label("Task 1").press("Enter");
      await label("Task 2").fill("Check offline mode");
      await label("Estimate for task 2 in minutes").fill("30");
      await p.keyboard.press("Tab");
      await expect(p.getByRole("region", { name: "Home preview" })).toContainText("2 tasks");
      await frame(ctx, "setup");
    },
    { empty: true, viewport: { width: 1440, height: 880 } },
  );
  console.log("Captured isolated screenshots in the test evidence directory.");
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
