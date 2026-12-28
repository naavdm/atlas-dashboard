const { run, expect, assert } = require("./harness.cjs");
const { readFileSync } = require("node:fs");
run(
  async ({ p, visit, button, label, shot, ready, restart }) => {
    await visit("/#settings");
    const select = (name) => p.getByRole("combobox", { name, exact: true });
    await select("Sidebar position").selectOption("right");
    assert((await p.getByRole("navigation").boundingBox()).x > 1200);
    await select("New task priority").selectOption("high");
    await select("New project progress").selectOption("weighted");
    await select("Performance mode").selectOption("low");
    await expect(select("Workspace refresh")).toHaveValue("slow");
    await p.getByText("Device diagnostics", { exact: true }).click();
    await button("Run diagnostics").click();
    const event = p.waitForEvent("download");
    await button("Save diagnostics").click();
    const doc = readFileSync(await (await event).path(), "utf8");
    assert(!doc.includes("Atlas test") && JSON.parse(doc).performance === "low");
    await restart();
    await visit("/#tasks");
    await button("New task").click();
    await expect(p.getByRole("dialog").getByRole("combobox", { name: "Priority", exact: true })).toHaveValue(
      "high",
    );
    await p.keyboard.press("Escape");
    await p.getByRole("link", { name: "Projects", exact: true }).click();
    await button("New project").click();
    await expect(select("Progress method")).toHaveValue("weighted");
    await p.keyboard.press("Escape");
    await p.getByRole("link", { name: "Time", exact: true }).click();
    await expect(p.locator(".wu-panel").getByRole("button", { name: "Start", exact: true })).toBeVisible();
    await p.keyboard.press("Control+k");
    await button("Focus").click();
    await p.getByRole("dialog").getByRole("button", { name: "Start", exact: true }).click();
    await p.keyboard.press("Escape");
    await expect(p.locator(".wu-panel").getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    await p.locator(".wu-panel").getByRole("button", { name: "Pause", exact: true }).click();
    await p.keyboard.press("Control+k");
    await button("Focus").click();
    await expect(p.getByRole("dialog").getByRole("button", { name: "Resume", exact: true })).toBeVisible();
    await p.keyboard.press("Escape");
    await p.setViewportSize({ width: 540, height: 720 });
    await button("Open navigation").click();
    assert((await p.getByRole("navigation").boundingBox()).x > 230);
    await p.getByRole("link", { name: "Home", exact: true }).click();
    await expect(button("Motion off in display settings")).toBeDisabled();
    console.log(
      "Diagnostics, right sidebar and drawer, defaults, low resource and focus command sync passed",
    );
  },
  { motion: "no-preference" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
