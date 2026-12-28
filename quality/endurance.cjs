// Opt-in real-time Chromium test. CPU sums the test browser's processes,
// expressed as a percentage of one logical core. No provider traffic.
const { run, save, expect, assert } = require("./harness.cjs");
const minutes = Number(process.env.ATLAS_SOAK_MINUTES || 60);
if (!Number.isInteger(minutes) || minutes < 5 || minutes > 720) throw Error("Choose 5 to 720 minutes");
run(
  async ({ p, b, visit, shot, url, post, ep }) => {
    const cd = await p.context().newCDPSession(p);
    const browser = await b.newBrowserCDPSession();
    await cd.send("Performance.enable");
    const stage = p.locator(".tw-stage");
    let requests = 0,
      transferred = 0,
      foreign = 0;
    p.on("request", (r) => {
      requests++;
      if (/^https?:/.test(r.url()) && !r.url().startsWith(url + "/")) foreign++;
    });
    await cd.send("Network.enable");
    cd.on("Network.loadingFinished", (r) => (transferred += r.encodedDataLength));
    const samples = [];
    const measure = async () => {
      const scene = await stage.evaluate((e) => {
        const v = e.querySelector("video"),
          q = v?.getVideoPlaybackQuality();
        return {
          motion: e.dataset.motion,
          mode: e.dataset.ambient,
          breathing: !!v && !v.paused,
          frames: q?.totalVideoFrames ?? 0,
          dropped: q?.droppedVideoFrames ?? 0,
          visible: !document.hidden,
          dom: document.querySelectorAll("*").length,
        };
      });
      const cpu = (await browser.send("SystemInfo.getProcessInfo")).processInfo;
      const m = Object.fromEntries(
        (await cd.send("Performance.getMetrics")).metrics.map((r) => [r.name, r.value]),
      );
      return { scene, cpu, m, requests, transferred };
    };
    // The raw Chromium counter includes overwritten onclick wrappers until
    // garbage collection. Read current DOM and window bindings separately.
    // Stay outside the timed interval and release all remote references.
    const attachedListeners = async () => {
      const objectGroup = "atlas-endurance-dom";
      let n = 0;
      try {
        for (const expression of ["document", "window"]) {
          const { result } = await cd.send("Runtime.evaluate", { expression, objectGroup });
          const { listeners } = await cd.send("DOMDebugger.getEventListeners", {
            objectId: result.objectId,
            depth: -1,
          });
          n += listeners.length;
        }
        return n;
      } finally {
        await cd.send("Runtime.releaseObjectGroup", { objectGroup });
      }
    };
    const clean = async () => {
      await cd.send("HeapProfiler.collectGarbage");
      const { m, scene } = await measure();
      return {
        dom: scene.dom,
        retainedNodes: m.Nodes,
        listeners: m.JSEventListeners,
        attachedListeners: await attachedListeners(),
        heap: m.JSHeapUsedSize,
      };
    };
    const round = (n) => Math.round(n * 100) / 100;
    const sample = async (phase, ms) => {
      const a = await measure();
      await p.waitForTimeout(ms);
      const z = await measure();
      const t = z.m.Timestamp - a.m.Timestamp;
      const spent = z.cpu.reduce((n, r) => {
        const old = a.cpu.find((q) => q.id === r.id && q.type === r.type);
        return n + (old ? Math.max(0, r.cpuTime - old.cpuTime) : 0);
      }, 0);
      const result = {
        phase,
        seconds: round(t),
        corePercent: round((100 * spent) / t),
        mainThread: round((100 * (z.m.TaskDuration - a.m.TaskDuration)) / t),
        networkRequests: z.requests - a.requests,
        bytes: z.transferred - a.transferred,
        layouts: z.m.LayoutCount - a.m.LayoutCount,
        frames: z.scene.frames - a.scene.frames,
        dropped: z.scene.dropped - a.scene.dropped,
        dom: z.scene.dom,
        listeners: z.m.JSEventListeners,
        attachedListeners: await attachedListeners(),
        heapMB: round(z.m.JSHeapUsedSize / 1048576),
        mode: z.scene.mode,
        moving: z.scene.motion,
      };
      samples.push(result);
      save("samples.json", samples);
      assert(z.scene.visible && a.scene.visible);
      assert.equal(foreign, 0);
      if (phase === "idle") {
        assert.equal(z.scene.motion, "false");
        assert(!z.scene.breathing);
        assert.equal(result.frames, 0);
      } else {
        assert.equal(z.scene.motion, "true");
        assert(z.scene.breathing);
        assert(result.frames > 0);
      }
      console.log(JSON.stringify(result));
    };
    // Give Insights and the daily workspace real, explicitly generated test history.
    const entries = Array.from({ length: 450 }, (_, i) => ({
      id: crypto.randomUUID(),
      at: new Date(Date.now() - (i + 1) * 3600000).toISOString(),
      provider: "Test lab",
      model: i % 3 ? "Model A" : "Model B",
      agent: "",
      project: i % 4 ? "Sample" : "Other",
      session: "synthetic-" + i,
      input: i * 9 + 10,
      output: 90,
      reasoning: 20,
      cacheRead: 0,
      cacheWrite: 0,
      cost: null,
      kind: "estimate",
    }));
    await post(ep("planner"), {
      expectedRevision: 0,
      requestId: crypto.randomUUID(),
      change: { action: "usageImport", id: crypto.randomUUID(), entries },
    });
    await visit("/");
    await expect(stage).toHaveAttribute("data-motion", "true");
    await expect(stage.locator(".home-twin-figure")).toHaveAttribute("data-breathing", "true");
    await expect(p.locator(".ac-insight .ac-fact")).toBeVisible();
    await p.waitForTimeout(1500);
    await sample("initial", 15000);
    await expect(stage).toHaveAttribute("data-motion", "false", { timeout: 72000 });
    await p.waitForTimeout(1500);
    const start = await clean();
    for (let i = 0; i < minutes; i += 5) await sample("idle", Math.min(minutes - i, 5) * 60000);
    const finish = await clean();
    const idle = samples.filter((r) => r.phase === "idle");
    const mean = (k) =>
      round(idle.reduce((s, r) => s + r[k] * r.seconds, 0) / idle.reduce((s, r) => s + r.seconds, 0));
    const result = {
      minutes,
      start,
      finish,
      idleCorePercent: mean("corePercent"),
      idleMainThread: mean("mainThread"),
      idleFrames: idle.reduce((n, r) => n + r.frames, 0),
      idleBytes: idle.reduce((n, r) => n + r.bytes, 0),
      idleRequests: idle.reduce((n, r) => n + r.networkRequests, 0),
    };
    save("summary.json", result);
    console.log(JSON.stringify(result));
    assert(finish.dom <= start.dom + 80);
    assert(finish.listeners <= start.listeners + 30);
    assert(finish.attachedListeners <= start.attachedListeners + 30);
    assert(finish.heap <= start.heap + 8 * 1048576);
    await p.mouse.move(180, 120);
    await expect(stage).toHaveAttribute("data-motion", "true");
    await sample("resumed", 9000);
    await shot("awake");
  },
  { starter: "developer", motion: "no-preference" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
