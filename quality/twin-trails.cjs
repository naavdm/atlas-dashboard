// Verify the painted result. A transform alone can rotate a blank layer or
// put a comet's tail on the wrong side of its leading edge.
const { run, assert, expect } = require("./harness.cjs");

run(
  async ({ p, visit, button }) => {
    await visit();
    const stage = p.locator(".tw-stage");
    await expect(stage).toHaveAttribute("data-motion", "true");
    await button("Pause motion").click();
    await expect(stage).toHaveAttribute("data-motion", "false");
    // Reveal the normally obscured parts of the rings in this test only.
    await stage.evaluate((e) => {
      for (const layer of e.querySelectorAll(".tw-stars,.home-twin-figure"))
        layer.style.visibility = "hidden";
    });
    for (const [width, height] of [
      [1440, 940],
      [2560, 1380],
      [768, 1024],
      [390, 844],
      [320, 640],
    ]) {
      await p.setViewportSize({ width, height });
      await stage.scrollIntoViewIfNeeded();
      await p.waitForTimeout(140);
      const geometry = await stage.evaluate((el) => {
        const scene = el.getBoundingClientRect();
        const ring = el.querySelector(".tw-orbits").getBoundingClientRect();
        const wrapper = el.querySelector(".home-twin-video").getBoundingClientRect();
        return {
          expected: Math.min(scene.width * 0.93, scene.height * 0.82),
          diameter: ring.width,
          square: Math.abs(ring.width - ring.height),
          center: Math.abs(scene.left + scene.width / 2 - wrapper.left - wrapper.width / 2),
          contentWidth: Math.min(scene.width, scene.height * 0.8),
          visible: wrapper.width,
        };
      });
      assert(
        geometry.diameter > 0 && Math.abs(geometry.diameter - geometry.expected) < 1 && geometry.square < 1,
        "Visible circular rings " + width,
      );
      assert(
        geometry.center < 1 && geometry.visible >= geometry.contentWidth * 0.6 - 1,
        "Whole centered figure " + width,
      );
      for (const ms of [0, 3700]) {
        await stage.evaluate((e, ms) => {
          for (const a of e.querySelector(".tw-orbits").getAnimations({ subtree: true })) a.currentTime = ms;
        }, ms);
        const png = (await stage.screenshot()).toString("base64");
        const trails = await p.evaluate(
          async ({ png, diameter, ms }) => {
            const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
            const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
            const { width: w, height: h } = image;
            const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
            const ctx = c.getContext("2d");
            ctx.drawImage(image, 0, 0);
            image.close();
            const pixels = ctx.getImageData(0, 0, w, h).data;
            function brightness(degrees, radius) {
              const angle = (degrees * Math.PI) / 180;
              let peak = 0;
              for (let offset = -3; offset <= 2; offset += 0.25) {
                const x = Math.floor(w / 2 + Math.sin(angle) * (radius + offset));
                const y = Math.floor(h / 2 - Math.cos(angle) * (radius + offset));
                peak = Math.max(peak, pixels[4 * (x + y * w) + 1]);
              }
              return peak;
            }
            return [false, true].flatMap((inner) =>
              [false, true].map((short) => {
                const d = inner ? -1 : 1;
                const end = (inner !== short ? 180 : 0) + (d * 360 * ms) / (inner ? 18000 : 26000);
                const r = diameter * (inner ? 0.4 : 0.5);
                // A thin stroke may straddle two pixels. Compare neighboring
                // rays around each sample rather than a single pixel column.
                const band = (degrees) =>
                  Math.max(...[-2, -1, 0, 1, 2].map((n) => brightness(end + (degrees + n) * d, r)));
                return {
                  inner,
                  short,
                  head: band(-4),
                  ahead: band(6),
                  tail: band(short ? -21 : -72),
                };
              }),
            );
          },
          { png, diameter: geometry.diameter, ms },
        );
        for (const t of trails) {
          const info = JSON.stringify({ width, ms, ...t });
          assert(t.head > t.ahead + 35, "Leading edge " + info);
          assert(t.head > t.tail + 25, "Tail fade " + info);
        }
      }
    }
    console.log("Both trails on each counter-rotating ring verified at two phases on five viewports");
  },
  { starter: "developer", motion: "no-preference" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
