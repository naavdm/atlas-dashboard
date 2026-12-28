// Real-time Chromium soak for the default automatic motion policy. Isolated
// fixture workspace, real rendering and timers. No live accounts or waits
// replaced with a virtual clock. CPU is summed against ONE logical core.
const { run, expect, assert, save } = require("./harness.cjs");

run(
  async ({ p, b, visit, button, shot }) => {
    const cd = await p.context().newCDPSession(p);
    const browser = await b.newBrowserCDPSession();
    await cd.send("Performance.enable");
    const stage = p.locator(".tw-stage");
    const body = stage.locator(".home-twin-figure");
    const metrics = async () =>
      Object.fromEntries((await cd.send("Performance.getMetrics")).metrics.map((r) => [r.name, r.value]));
    const cpu = async () => (await browser.send("SystemInfo.getProcessInfo")).processInfo;
    const scene = () =>
      stage.evaluate((el) => {
        const video = el.querySelector("video");
        const q = video?.getVideoPlaybackQuality();
        return {
          moving: el.dataset.motion,
          mode: el.dataset.ambient,
          breathing: !!video && !video.paused,
          frames: q?.totalVideoFrames || 0,
          dropped: q?.droppedVideoFrames || 0,
          transforms: [...el.querySelectorAll(".tw-stars i,.tw-orbits i")].map(
            (n) => getComputedStyle(n).transform,
          ),
        };
      });
    const round = (n) => Math.round(n * 100) / 100;
    const samples = [];
    let requests = 0;
    p.on("request", () => requests++);
    async function measure(name, moving, breathing) {
      await p.waitForTimeout(650);
      const before = await scene();
      const a = await metrics(),
        start = await cpu();
      requests = 0;
      await p.waitForTimeout(6000);
      const end = await cpu(),
        z = await metrics();
      const after = await scene();
      const seconds = z.Timestamp - a.Timestamp;
      let spent = 0;
      for (const process of end) {
        const old = start.find((r) => r.id === process.id && r.type === process.type);
        if (old) spent += Math.max(0, process.cpuTime - old.cpuTime);
      }
      const sample = {
        name,
        mode: after.mode,
        seconds: round(seconds),
        requests,
        movingLayers: after.transforms.filter((v, i) => v !== before.transforms[i]).length,
        frames: after.frames - before.frames,
        dropped: after.dropped - before.dropped,
        browserCorePercent: round((100 * spent) / seconds),
        mainThreadPercent: round((100 * (z.TaskDuration - a.TaskDuration)) / seconds),
        layouts: z.LayoutCount - a.LayoutCount,
        stylePasses: z.RecalcStyleCount - a.RecalcStyleCount,
        heapMB: round(z.JSHeapUsedSize / 1048576),
        nodes: z.Nodes,
      };
      samples.push(sample);
      console.log(JSON.stringify(sample));
      save("power.json", { chromium: b.version(), samples });
      assert.equal(after.moving, String(moving), name + " stage");
      assert.equal(after.breathing, breathing, name + " video");
      assert.equal(sample.movingLayers, moving ? 38 : 0, name + " layers");
      assert.equal(sample.frames > 0, breathing, name + " decoded frames");
    }
    await visit();
    await expect(body).toHaveAttribute("data-breathing", "true");
    await shot("desktop");
    await measure("automatic", true, true);
    await p.keyboard.press("Control+k");
    await p.getByRole("dialog").first().waitFor();
    await measure("search", false, false);
    await p.keyboard.press("Escape");
    await expect(body).toHaveAttribute("data-breathing", "true");
    // Wait through both the one-minute motion deadline and background
    // version checks. The user can keep the dashboard open indefinitely.
    await p.waitForTimeout(62000);
    await expect(stage).toHaveAttribute("data-motion", "false");
    await measure("automatic-rest", false, false);
    await p.mouse.move(60, 70);
    await expect(stage).toHaveAttribute("data-motion", "true");
    await measure("resumed", true, true);
    await button("Pause motion").click();
    await measure("manual-pause", false, false);
    await button("Play motion").click();
    await p.setViewportSize({ width: 390, height: 640 });
    await p.locator("#main-content").evaluate((e) => e.scrollTo(0, 0));
    await expect(stage).toHaveAttribute("data-motion", "false");
    await measure("phone-offscreen", false, false);
    await stage.scrollIntoViewIfNeeded();
    await expect(stage).toHaveAttribute("data-motion", "true");
    await measure("phone-visible", true, false);
    await shot("mobile");
  },
  { starter: "developer", motion: "no-preference" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
