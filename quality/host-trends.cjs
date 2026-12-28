const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(async ({ p, visit, button, shot }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const now = Date.now() - 3 * 60000;
  let points = 0,
    mode = "ok";
  await p.route("**/atlas/owner/system/**", async (route) => {
    if (mode === "offline") return route.abort("internetdisconnected");
    points++;
    const data = {
      at: now + points * 30000,
      preview: false,
      cpus: 12,
      network: { adapters: 2, ipv4: 2, ipv6: 1 },
      platform: "linux",
      uptime: 3600 + points * 30,
      cpu: points * 5,
      atlasCpu: points === 1 ? 0 : 1.5,
      memory: 16 * 2 ** 30,
      free: (12 - points) * 2 ** 30,
      disk: 100 * 2 ** 30,
      available: 34 * 2 ** 30,
      rss: 48 * 2 ** 20,
    };
    return route.fulfill({ json: data });
  });
  await visit("/#activity");
  await p.getByText("Recent host readings").click();
  await p.getByText("The next reading will start a trend.").waitFor();
  await button("Refresh system status").click();
  await p.getByText("Peak · 10%").waitFor();
  const chart = p.getByRole("slider", { name: "Host CPU trend" });
  await chart.focus();
  await chart.press("Home");
  await expect(chart).toHaveAttribute("aria-valuetext", / 5%$/);
  await chart.press("End");
  await expect(chart).toHaveAttribute("aria-valuetext", / 10%$/);
  const picker = p.getByRole("combobox", { name: "Metric" });
  await picker.selectOption("server");
  await p.getByText("Peak · 1.5%").waitFor();
  await picker.selectOption("rss");
  await p.getByText("Peak · 48 MB").waitFor();
  await picker.selectOption("memory");
  await p.getByText("Peak · 37.5%").waitFor();
  assert.equal(points, 2, "Local chart controls do not poll");
  await shot("host-readings");
  assert.deepEqual(await check(p), []);
  mode = "offline";
  await button("Refresh system status").click();
  await p.getByText(/^Last successful check /).waitFor();
  mode = "ok";
  await button("Retry now").click();
  await button("Retry now").waitFor({ state: "detached" });
  await p.getByText("Peak · 43.8%").waitFor();
  await p.setViewportSize({ width: 360, height: 800 });
  await picker.scrollIntoViewIfNeeded();
  await expect(p.getByText("3 samples")).toBeVisible();
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await shot("host-mobile");
  console.log(
    "Host readings • synthetic samples, offline recovery, keyboard, small screens and no extra polling on chart changes passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
