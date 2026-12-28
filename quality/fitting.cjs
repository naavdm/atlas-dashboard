const { run, save, assert } = require("./harness.cjs");
const { populate } = require("./populated.cjs");
const sizes = [
  [1366, 768],
  [1440, 900],
  [1850, 896],
  [1920, 1080],
  [2515, 1283],
  [2560, 1440],
  [3440, 1440],
  [3840, 2160],
];
run(
  async (ctx) => {
    const { p, shot } = ctx;
    await populate(ctx);
    const data = [];
    for (const [width, height] of sizes) {
      await p.setViewportSize({ width, height });
      await p.waitForTimeout(210);
      const result = await p.evaluate(() => {
        const main = document.querySelector("main");
        const widgets = {};
        const clipped = [];
        for (const c of main.querySelectorAll(".home-personal-cell")) {
          const content = c.firstElementChild;
          widgets[c.dataset.widget] = [
            c.clientWidth,
            c.clientHeight,
            content.scrollHeight - content.clientHeight,
          ];
          if (
            content.clientHeight <= 0 ||
            content.scrollHeight > content.clientHeight + 1 ||
            content.scrollWidth > content.clientWidth + 1
          )
            clipped.push(c.dataset.widget);
        }
        return {
          width: innerWidth,
          height: innerHeight,
          beyondScreen: main.scrollHeight - main.clientHeight,
          widgets,
          clipped,
        };
      });
      data.push(result);
      console.log(
        width,
        "extra",
        result.beyondScreen,
        "heights",
        Object.values(result.widgets)
          .map((x) => x[1])
          .join(","),
        "clipping",
        result.clipped.join(",") || "none",
      );
      if (width === 1850 || width === 1366 || width === 2515) await shot("developer-" + width);
    }
    save("heights.json", data);
    assert.deepEqual(
      data.filter((r) => r.clipped.length).map((r) => r.width),
      [],
    );
    assert.deepEqual(
      data.filter((r) => r.beyondScreen > 1).map((r) => r.width),
      [],
      "Unexpected scrolling in the standard desktop Developer layout",
    );
  },
  { starter: "developer" },
).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
