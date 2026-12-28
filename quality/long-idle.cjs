// Run in a real Chromium window (under a virtual display on CI).
// Sample all browser processes in CPU seconds. Do not equate this with % of a machine.
const { run, assert, save, expect } = require("./harness.cjs");
const { setTimeout: wait } = require("node:timers/promises");
run(
  async ({ p, b, button, visit }) => {
    const cd = await p.context().newCDPSession(p);
    const all = await b.newBrowserCDPSession();
    await cd.send("Performance.enable");
    const cpu = async () =>
      (await all.send("SystemInfo.getProcessInfo")).processInfo.reduce((a, x) => a + x.cpuTime, 0);
    let requests = 0;
    p.on("request", () => requests++);
    const measure = async () => {
      const m = Object.fromEntries(
        (await cd.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]),
      );
      const state = await p.evaluate(() => {
        const stage = document.querySelector(".tw-stage");
        const v = stage.querySelector("video");
        return {
          motion: stage.dataset.motion === "true",
          hidden: document.hidden,
          paused: v?.paused ?? true,
          frames: v?.getVideoPlaybackQuality().totalVideoFrames ?? 0,
        };
      });
      return {
        cpu: await cpu(),
        time: performance.now(),
        requests,
        main: m.TaskDuration,
        heap: m.JSHeapUsedSize / (1024 * 1024),
        nodes: m.Nodes,
        ...state,
      };
    };
    const out = { chromium: b.version(), slices: {} };
    const sample = async (name, ms, moving) => {
      await cd.send("HeapProfiler.collectGarbage");
      await wait(450);
      const start = await measure();
      await wait(ms);
      const end = await measure();
      const seconds = (end.time - start.time) / 1000;
      const slice = {
        seconds,
        browserCorePercent: (100 * (end.cpu - start.cpu)) / seconds,
        mainThreadPercent: (100 * (end.main - start.main)) / seconds,
        requests: end.requests - start.requests,
        frames: end.frames - start.frames,
        hidden: end.hidden,
        paused: end.paused,
        heapAfterGcMB: start.heap,
        heapEndMB: end.heap,
        nodes: end.nodes,
      };
      out.slices[name] = slice;
      console.log(name, JSON.stringify(slice));
      save("idle.json", out);
      for (const state of [start, end]) {
        assert.equal(state.motion, moving, name + " motion");
        assert.equal(state.paused, !moving, name + " video");
        assert.equal(state.hidden, false, name + " visibility");
      }
      if (moving) assert.ok(slice.frames > 0);
      else assert.ok(slice.frames <= 1);
    };
    await visit();
    const stage = p.locator(".tw-stage");
    const motion = async (on) => expect(stage).toHaveAttribute("data-motion", String(on));
    await motion(true);
    await wait(1200);
    await sample("playing", 20000, true);
    await expect(stage).toHaveAttribute("data-motion", "false", { timeout: 62000 });
    await sample("rest", 65000, false);
    await p.mouse.move(160, 220);
    await motion(true);
    await button("Pause motion").click();
    await motion(false);
    await sample("paused", 65000, false);
    await button("Play motion").click();
    await motion(true);
    // Playwright forces tab focus. Measure real tab hiding separately.
    await sample("resume", 6000, true);
  },
  { headed: true, motion: "no-preference" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
