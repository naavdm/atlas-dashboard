const { run, expect, assert } = require("./harness.cjs");
run(async ({ p, visit, button, ready, shot }) => {
  await visit();
  await shot("nav");
  await button("Expand sidebar").click();
  await p.getByRole("link", { name: "Settings", exact: true }).click();
  await p.getByLabel("Text size").selectOption("large");
  await p.reload();
  await ready();
  await expect(p.getByLabel("Text size")).toHaveValue("large");
  await shot("settings");
  await p.keyboard.press("Control+k");
  await p.getByRole("searchbox").fill("Home");
  await p.keyboard.press("Enter");
  await button("Display mode").click();
  await expect(p.getByRole("navigation")).toHaveCount(0);
  await p.keyboard.press("Escape");
  await p.keyboard.press("Shift+P");
  await expect(p.locator(".atlas-home")).toBeHidden();
  await button("Reveal workspace").click();
  await expect(button("Collapse sidebar")).toBeVisible();
  await p.setViewportSize({ width: 320, height: 680 });
  await button("Open navigation").click();
  await p.getByRole("link", { name: "Settings", exact: true }).click();
  await p.getByLabel("Header clock").waitFor();
  await shot("nav-phone");
  const order = p.locator("summary", { hasText: "Show and reorder pages" });
  await order.press("Enter");
  for (const [page, direction, next] of [
    ["Tasks", "down", "down"],
    ["Tasks", "up", "down"],
    ["Personal", "up", "up"],
    ["Personal", "down", "up"],
  ]) {
    await button("Move " + page + " " + direction).press("Enter");
    const arrow = button("Move " + page + " " + next);
    await expect(arrow).toBeFocused();
    await expect(arrow).toBeInViewport();
    await expect(order.locator("..").getByRole("status")).toContainText(page + " moved");
  }
  await order.press("Space");
  assert(await p.locator("#main-content").evaluate((e) => e.clientWidth >= e.scrollWidth - 1));
  await p.goBack();
  await button("Customize Home").click();
  await p.locator(".live-launch").click();
  await p.locator(".live-toolbar").waitFor();
  console.log("Navigation, Ctrl+K, persistence, privacy, display mode, mobile and Home editor passed");
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
