// Report real loopback timings and Chromium CPU time. No synthetic timing target.
const { run, save, assert } = require("./harness.cjs");
const mode = process.env.ATLAS_BENCH_MOTION || "system";
const starter = process.env.ATLAS_BENCH_LAYOUT || "full";
const mobile = process.env.ATLAS_BENCH_PHONE === "1";
const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 940 };
const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
run(
  async ({ p, b, visit, companyId, shot }) => {
    const cd = await p.context().newCDPSession(p);
    const browserCD = await b.newBrowserCDPSession();
    const cpu = async () =>
      (await browserCD.send("SystemInfo.getProcessInfo")).processInfo.reduce((a, b) => a + b.cpuTime, 0);
    const metrics = async () =>
      Object.fromEntries((await cd.send("Performance.getMetrics")).metrics.map((v) => [v.name, v.value]));
    await cd.send("Performance.enable");
    await cd.send("Network.enable");
    await p.addInitScript(
      ({ mode, companyId }) => {
        localStorage.setItem("atlas.studio.v1:" + companyId, JSON.stringify({ motion: mode }));
        document.addEventListener("atlas:launch-ready", () => performance.mark("dashboard-ready"), {
          once: true,
        });
        const observer = new MutationObserver(() => {
          const overlay = document.querySelector("#atlas-launch");
          if (!overlay) return;
          if (
            overlay.getAttribute("aria-hidden") === "true" &&
            !performance.getEntriesByName("interactive").length
          )
            performance.mark("interactive");
          if (overlay.hidden) {
            performance.mark("revealed");
            observer.disconnect();
          }
        });
        observer.observe(document, {
          subtree: true,
          attributes: true,
          attributeFilter: ["aria-hidden", "hidden"],
        });
      },
      { mode, companyId },
    );
    let requests = 0;
    let wire = 0;
    let videoWire = 0;
    let videoDiskHits = 0;
    const pending = new Map();
    cd.on("Network.requestWillBeSent", (e) => {
      pending.set(e.requestId, new URL(e.request.url).pathname.endsWith(".webm"));
    });
    cd.on("Network.responseReceived", (e) => {
      if (pending.get(e.requestId) && e.response.fromDiskCache) videoDiskHits++;
    });
    cd.on("Network.loadingFinished", (e) => {
      if (pending.get(e.requestId)) videoWire += e.encodedDataLength;
      if (pending.delete(e.requestId)) wire += e.encodedDataLength;
    });
    cd.on("Network.loadingFailed", (e) => pending.delete(e.requestId));
    p.on("request", () => requests++);
    const launches = [];
    for (const style of ["cold", "warm"]) {
      for (let i = 0; i < 5; i++) {
        if (style === "cold") await cd.send("Network.clearBrowserCache");
        pending.clear();
        wire = 0;
        videoWire = 0;
        videoDiskHits = 0;
        await visit();
        const result = await p.evaluate(() => {
          const mark = (n) => performance.getEntriesByName(n)[0]?.startTime;
          const resources = performance.getEntriesByType("resource");
          return {
            ready: mark("dashboard-ready"),
            paint: mark("first-contentful-paint"),
            interactive: mark("interactive"),
            visible: mark("revealed"),
            transfer: resources.reduce((n, r) => n + r.transferSize, 0),
          };
        });
        assert(result.ready && result.visible && result.interactive, "Missing launch marks");
        const wireAtReveal = wire;
        const frame = await p.evaluate(async () => {
          const el = document.querySelector(".tw-stage video");
          if (!el) return null;
          const until = performance.now() + 2500;
          while (el.currentTime <= 0 && performance.now() < until)
            await new Promise((r) => setTimeout(r, 25));
          return el.currentTime > 0;
        });
        launches.push({ ...result, style, wireAtReveal, wire, frame, videoWire, videoDiskHits });
      }
    }
    await shot("benchmark");
    await p.waitForTimeout(1000);
    const motion = () =>
      p.evaluate(() => ({
        driver: document.querySelector(".tw-stage")?.dataset.ambient ?? null,
        time: document.querySelector(".tw-stage video")?.currentTime ?? null,
        layers: [...document.querySelectorAll(".tw-stars i,.tw-orbits i")].map(
          (e) => getComputedStyle(e).transform,
        ),
        running: document.getAnimations().filter((a) => a.playState === "running").length,
      }));
    const before = await motion();
    await p.waitForTimeout(540);
    const after = await motion();
    const animations = {
      driver: after.driver,
      native: after.running,
      videoAdvanced: before.time !== after.time,
      movingLayers: after.layers.filter((value, i) => value !== before.layers[i]).length,
      ambientLayers: after.layers.length,
    };
    const quality = () =>
      p.evaluate(() => {
        const q = document.querySelector(".tw-stage video")?.getVideoPlaybackQuality();
        return q ? { total: q.totalVideoFrames, dropped: q.droppedVideoFrames } : null;
      });
    const a = await quality();
    const start = await metrics(),
      cpuStart = await cpu();
    requests = 0;
    await p.waitForTimeout(14000);
    const end = await metrics(),
      cpuEnd = await cpu(),
      seconds = end.Timestamp - start.Timestamp;
    const z = await quality();
    const video = a && z ? { frames: z.total - a.total, dropped: z.dropped - a.dropped } : null;
    const out = {
      mode,
      starter,
      viewport,
      chromium: b.version(),
      animations,
      video,
      launches,
      medians: Object.fromEntries(
        ["cold", "warm"].map((style) => [
          style,
          Object.fromEntries(
            ["ready", "paint", "interactive", "visible", "transfer", "wireAtReveal", "wire"].map((key) => [
              key,
              median(launches.filter((v) => v.style === style).map((v) => v[key])),
            ]),
          ),
        ]),
      ),
      idle: {
        seconds,
        requests,
        mainThreadPercent: (100 * (end.TaskDuration - start.TaskDuration)) / seconds,
        browserCorePercent: (100 * (cpuEnd - cpuStart)) / seconds,
        jsHeapMB: end.JSHeapUsedSize / 1048576,
        nodes: end.Nodes,
        layout: end.LayoutCount - start.LayoutCount,
      },
    };
    console.log(JSON.stringify({ ...out, launches: undefined }));
    save("timings.json", out);
  },
  { motion: "no-preference", starter, viewport },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
