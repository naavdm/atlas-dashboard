const { run, expect, assert } = require("./harness.cjs");
run(async ({ p, button, label, visit, ready, shot, restart }) => {
  await visit("/#settings");
  await label("Start in display mode when opening Home").check();
  await label("Open Atlas with the privacy cover on").check();
  await label("Show selected widgets only").check();
  await p.getByText("Display selection · 2").click();
  const field = p.locator(".st-fold").filter({ hasText: "Display selection" });
  await field.getByLabel("Local clock", { exact: true }).uncheck();
  await visit("/");
  await button("Reveal workspace").click();
  await expect(p.locator("[data-widget]")).toHaveCount(1);
  await expect(p.locator("[data-widget=year]")).toBeVisible();
  await expect(p.locator(".home-personal-grid")).toHaveAttribute("inert", "");
  await p.keyboard.press("Control+k");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await button("Exit display mode").click();
  await p.locator("[data-widget=todos]").waitFor();
  await button("Display mode").click();
  await expect(p.locator("[data-widget=todos]")).toHaveCount(0);
  await p.keyboard.press("Escape");
  await p.locator("[data-widget=todos]").waitFor();
  await visit("/#settings");
  await p.reload();
  await ready();
  await button("Reveal workspace").click();
  await p.getByText("Display selection · 1", { exact: true }).click();
  await field.getByLabel("Year progress", { exact: true }).uncheck();
  await label("Open Atlas with the privacy cover on").uncheck();
  await restart();
  await visit("/");
  await p.getByText(/No selected widgets are visible/).waitFor();
  await button("Exit display mode").click();
  await p.locator("[data-widget=todos]").waitFor();
  await visit("/#tasks");
  await p.getByRole("heading", { name: "Tasks", exact: true }).waitFor();
  console.log(
    "Protected launch, inert widget selection, safe empty selection, Home preserved, direct links available and display exits verified",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
