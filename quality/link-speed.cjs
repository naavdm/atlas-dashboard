// Opt-in network benchmark. Use a disposable loopback browser, synthetic data and a Chromium CDP throttle.
// Timings are observations, never assertions about a particular real mobile or Tailscale network.
const { run, save, assert } = require("./harness.cjs");
const mbps = Number(process.env.ATLAS_LINK_MBPS || 3);
const latency = Number(process.env.ATLAS_LINK_RTT || 120);
const runs = Number(process.env.ATLAS_LINK_RUNS || 3);
const home = process.env.ATLAS_LINK_PAGE !== "welcome";
const median = (values) => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];
const setup = { mbps, latency, runs, page: home ? "full" : "welcome" };
assert(mbps > 0 && latency > 0 && Number.isInteger(runs) && runs > 0 && runs <= 15);
run(
  async ({ p, b, url, shot }) => {
    await p.setViewportSize({ width: 390, height: 844 });
    const cd = await p.context().newCDPSession(p);
    await cd.send("Network.enable");
    await cd.send("Network.emulateNetworkConditions", {
      offline: false,
      latency,
      downloadThroughput: (mbps * 1e6) / 8,
      uploadThroughput: 1e6 / 8,
      connectionType: "cellular4g",
    });
    await p.addInitScript(() => {
      document.addEventListener("atlas:launch-ready", () => performance.mark("dashboard-ready"), {
        once: true,
      });
      const observer = new MutationObserver(() => {
        const el = document.getElementById("atlas-launch");
        if (!el) return;
        if (el.getAttribute("aria-hidden") === "true" && !performance.getEntriesByName("interactive").length)
          performance.mark("interactive");
        if (el.hidden) {
          performance.mark("revealed");
          observer.disconnect();
          // Measure in the document. Polling latency from the automation
          // process can dwarf the remaining frame on a warm tab.
          requestAnimationFrame(async () => {
            await document.fonts.ready;
            performance.mark("fonts-ready");
            await Promise.all(
              [...document.images]
                .filter((el) => el.getBoundingClientRect().height > 0)
                .map((el) => el.decode().catch(() => {})),
            );
            performance.mark("content-settled");
          });
        }
      });
      observer.observe(document, {
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-hidden", "hidden"],
      });
    });
    const samples = [];
    for (let i = 0; i < runs; i++) {
      await cd.send("Network.clearBrowserCache");
      for (const style of ["cold", "warm"]) {
        await p.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
        await p.locator("#atlas-launch").waitFor({ state: "hidden", timeout: 45000 });
        await p
          .locator(home ? ".atlas-home" : "form.as-landing, form.as-card")
          .first()
          .waitFor();
        await p.waitForFunction(() => performance.getEntriesByName("content-settled").length > 0);
        const r = await p.evaluate(() => {
          const at = (n) => Math.round(performance.getEntriesByName(n)[0]?.startTime ?? 0);
          const items = [
            ...performance.getEntriesByType("navigation"),
            ...performance.getEntriesByType("resource"),
          ].map((e) => {
            const { pathname } = new URL(e.name);
            return {
              path: pathname.startsWith("/api/") ? "workspace" : pathname,
              begin: Math.round(e.startTime),
              end: Math.round(e.responseEnd),
              size: e.transferSize,
              bytes: e.decodedBodySize,
            };
          });
          return {
            paint: at("first-contentful-paint"),
            ready: at("dashboard-ready"),
            interactive: at("interactive"),
            visible: at("revealed"),
            fonts: at("fonts-ready"),
            settled: at("content-settled"),
            transfer: items.reduce((sum, e) => sum + e.size, 0),
            items,
          };
        });
        assert(r.ready && r.visible && r.interactive, "Missing launch landmarks");
        samples.push({ style, ...r });
        if (!i) await shot(style);
      }
      save("samples.json", samples);
    }
    const ms = {};
    for (const size of ["cold", "warm"])
      ms[size] = Object.fromEntries(
        ["paint", "ready", "interactive", "visible", "fonts", "settled", "transfer"].map((k) => [
          k,
          median(samples.filter((r) => r.style === size).map((r) => r[k])),
        ]),
      );
    const summary = { ...setup, chromium: b.version(), medians: ms };
    save("summary.json", summary);
    console.log(JSON.stringify(summary));
  },
  { empty: !home, starter: "full" },
).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
