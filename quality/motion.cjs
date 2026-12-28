const { run, expect, assert } = require("./harness.cjs");
run(
  async ({ p, visit, button, ready, shot, restart }) => {
    await visit();
    const stage = p.locator(".tw-stage");
    const video = p.locator(".tw-stage video");
    const body = p.locator(".home-twin-figure");
    const sample = () =>
      stage.evaluate((e) => ({
        rings: [...e.querySelectorAll(".tw-orbits i")].map((e) => getComputedStyle(e).transform),
        stars: [...e.querySelectorAll(".tw-stars i")].map((e) => getComputedStyle(e).transform),
        pos: e.querySelector("video")?.currentTime ?? 0,
        paused: e.querySelector("video")?.paused ?? true,
        native: e.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length,
      }));
    // Playback alone is insufficient. A VP9 decoder may silently discard
    // the alpha plane, leaving a black rectangle behind the moving figure.
    const checkAlpha = async (pose) => {
      const result = await video.evaluate((v) => {
        const c = Object.assign(document.createElement("canvas"), { width: 2, height: 1 });
        const ctx = c.getContext("2d");
        ctx.drawImage(v, 0, 0, 1, 1, 0, 0, 1, 1);
        ctx.drawImage(v, Math.floor(v.videoWidth / 2), Math.floor(v.videoHeight / 3), 1, 1, 1, 0, 1, 1);
        const data = ctx.getImageData(0, 0, 2, 1).data;
        return { edge: data[3], interior: data[7], mask: getComputedStyle(v).maskImage };
      });
      assert(result.interior > 128, "Decoded image has a visible body");
      if (result.edge > 16)
        assert(
          result.mask.includes("home-twin-" + pose + "-breath-v1.png"),
          "Opaque video requires matching pose mask",
        );
      console.log("Twin", pose, result.mask === "none" ? "native alpha" : "restored mask");
    };
    const check = async (moving, breathing) => {
      await p.waitForTimeout(330);
      const before = await sample();
      await p.waitForTimeout(540);
      const after = await sample();
      assert.equal(after.pos > before.pos, breathing, "video currentTime");
      assert.equal(before.rings.length, 2);
      assert.equal(after.stars.length, 36);
      for (const name of ["stars", "rings"])
        assert.equal(
          after[name].every((v, i) => v !== before[name][i]),
          moving,
          name + " motion",
        );
      assert.equal(after.paused, !breathing);
    };
    await expect(stage).toHaveAttribute("data-ambient", "synced");
    await expect(body).toHaveAttribute("data-breathing", "true");
    await check(true, true);
    await checkAlpha("confident");
    await shot("playing");
    for (const name of ["casual", "arms-crossed", "confident"]) {
      await button("Change pose").click();
      await expect(body).toHaveAttribute("data-pose", name);
      await expect(video).toHaveCount(1);
      await check(true, true);
      await checkAlpha(name);
    }
    await button("Pause motion").click();
    await check(false, false);
    await restart();
    await p.reload();
    await ready();
    await button("Play motion").waitFor();
    await check(false, false);
    await button("Play motion").click();
    await expect(body).toHaveAttribute("data-breathing", "true");
    await check(true, true);
    await button("Digital Twin settings").click();
    await check(false, false);
    await p.keyboard.press("Escape");
    await check(true, true);
    await p.keyboard.press("Control+k");
    await p.getByRole("dialog").first().waitFor();
    await check(false, false);
    await p.keyboard.press("Escape");
    await check(true, true);
    await p.keyboard.press("Shift+P");
    await check(false, false);
    await button("Reveal workspace").click();
    await check(true, true);
    const setMode = async (v) => {
      await p.getByRole("link", { name: "Settings", exact: true }).click();
      await p.getByRole("combobox", { name: "Performance mode" }).selectOption(v);
      await p.getByRole("link", { name: "Home", exact: true }).click();
      await stage.waitFor();
    };
    await setMode("balanced");
    await expect(stage).toHaveAttribute("data-ambient", "balanced");
    await expect(video).toHaveCount(0);
    await check(true, false);
    await setMode("full");
    await expect(body).toHaveAttribute("data-breathing", "true");
    await check(true, true);
    assert((await sample()).native > 0);
    await p.emulateMedia({ reducedMotion: "reduce" });
    await check(false, false);
    await p.emulateMedia({ reducedMotion: "no-preference" });
    await check(true, true);
    await setMode("system");
    await p.setViewportSize({ width: 390, height: 640 });
    await p.locator("#main-content").evaluate((e) => e.scrollTo(0, 0));
    await expect(stage).toHaveAttribute("data-motion", "false");
    await check(false, false);
    await stage.scrollIntoViewIfNeeded();
    await expect(stage).toHaveAttribute("data-motion", "true");
    await check(true, false);
    await shot("phone");
    console.log(
      "Twin motion, three poses, pause, restart, privacy, settings, visibility, mobile and system motion passed",
    );
  },
  { motion: "no-preference", starter: "developer" },
).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
