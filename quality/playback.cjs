const { run, assert, expect } = require("./harness.cjs");
run(
  async ({ p, visit, button, shot }) => {
    let blocked = 0;
    await p.route("**/*.webm", (route) => {
      blocked++;
      return route.fulfill({ status: 503, contentType: "text/plain", body: "Unavailable in this test" });
    });
    const twin = p.locator(".home-twin-figure");
    const stage = p.locator(".tw-stage");
    const figure = twin.locator("svg image");
    const still = async (pose) => {
      await expect(twin).toHaveAttribute("data-pose", pose);
      await expect(twin).toHaveAttribute("data-renderer", "still");
      await expect(twin).toHaveAttribute("data-breathing", "false");
      await expect(figure).toHaveAttribute("opacity", "1");
      assert((await figure.getAttribute("href")).includes(pose));
      await expect(stage.locator("video")).toHaveCount(0);
    };
    await visit();
    await expect.poll(() => blocked).toBeGreaterThan(0);
    await still("confident");
    await button("Change pose").click();
    await still("casual");
    const layer = stage.locator(".tw-orbits i").first();
    const rotation = () => layer.evaluate((e) => getComputedStyle(e).transform);
    const old = await rotation();
    await expect.poll(rotation).not.toEqual(old);
    await shot("offline-figure");
    await p.unroute("**/*.webm");
    await p.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(twin).toHaveAttribute("data-breathing", "true");
    await expect(twin).toHaveAttribute("data-pose", "casual");
    await expect(stage.locator("video")).toHaveCount(1);
    await expect.poll(() => stage.locator("video").evaluate((e) => e.currentTime)).toBeGreaterThan(0.1);
    await button("Change pose").click();
    await expect(twin).toHaveAttribute("data-pose", "arms-crossed");
    await expect(stage.locator("video")).toHaveCount(1);
    await stage.locator("video").evaluate((v) => v.dispatchEvent(new Event("error")));
    await still("arms-crossed");
    await button("Pause motion").click();
    await expect(stage).toHaveAttribute("data-motion", "false");
    console.log("Blocked video, pose, ambient motion, reconnection, decoder failure and pause passed");
  },
  { motion: "no-preference", starter: "developer" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
