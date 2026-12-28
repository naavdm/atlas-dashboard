const { run, expect } = require("./harness.cjs");
run(
  async ({ p, b, visit, button, url }) => {
    await visit("/");
    const edit = async () => {
      await button("Edit appearance").click();
      await expect(p.frameLocator(".ap-screen iframe").locator(".home-grid")).toBeVisible();
    };
    await edit();
    const input = p.getByRole("textbox", { name: "Theme name" });
    await input.fill("Test mobile");
    await p.evaluate(() => {
      window.savedSet = Storage.prototype.setItem;
      Storage.prototype.setItem = () => {
        throw new Error("Quota exceeded");
      };
    });
    await button("Save theme").click();
    await expect(p.locator("#ap-error")).toContainText("Couldn’t save");
    await expect(p.locator("html")).not.toHaveAttribute("data-look");
    await p.evaluate(() => (Storage.prototype.setItem = window.savedSet));
    await button("Save theme").click();
    await expect(p.locator("html")).toHaveAttribute("data-look", "inter");
    const tab = await p.context().newPage();
    await tab.goto(url + "/#settings/display");
    await expect(tab.getByRole("combobox", { name: "Custom theme" })).toHaveValue("Test mobile");
    await edit();
    await button("Iris").click();
    await tab.getByRole("radio", { name: "Ion", exact: true }).check();
    await expect(p.locator("#ap-error")).toContainText("another tab");
    await expect(button("Update theme")).toBeDisabled();
    await button("Cancel").click();
    await tab.getByRole("combobox", { name: "Custom theme" }).selectOption("Test mobile");
    await expect(p.locator("html")).toHaveAttribute("data-look", "inter");
    await tab.close();
    const device = await b.newPage({ viewport: { width: 320, height: 560 }, hasTouch: true });
    await device.goto(url + "/#settings/display");
    await expect(device.getByRole("radio", { name: "Aurora", exact: true })).toBeChecked();
    await expect(device.locator(".ap-saved")).toHaveCount(0);
    await device.close();
    await button("Customize Home").click();
    const mini = p.frameLocator('iframe[title="Edit Home in miniature"]');
    await expect(mini.locator("html")).toHaveAttribute("data-look", "inter");
    await mini.locator("[data-live-id]").first().click();
    await button("Widget settings").click();
    await expect(p.frameLocator('iframe[title="Live widget preview"]').locator("html")).toHaveAttribute(
      "data-look",
      "inter",
    );
    console.log(
      "Blocked storage, retry, cross-tab conflict handling, independent device profile, miniature and widget preview inheritance passed",
    );
  },
  { starter: "developer" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
