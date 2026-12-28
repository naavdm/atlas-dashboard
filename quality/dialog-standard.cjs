const { run, assert, expect } = require("./harness.cjs");

run(async ({ p, visit, button, shot, get, ep }) => {
  await visit();
  const layouts = () => get(ep("home-layouts"));
  const initial = await layouts();
  const fits = async (popup) => {
    await expect(popup).toBeVisible();
    await p.evaluate(() => document.fonts.ready);
    assert(await popup.evaluate((el) => {
      const bounds = el.getBoundingClientRect();
      return el.scrollWidth <= el.clientWidth + 1 && bounds.left >= -1 && bounds.right <= innerWidth + 1;
    }));
  };

  const deadlines = p.getByRole("dialog", { name: "Deadlines" });
  await button("Manage deadlines").click();
  await fits(deadlines);
  await deadlines.getByLabel("Deadline name").fill("Ship the first milestone");
  await deadlines.getByLabel("Due date").fill("2030-10-12");
  await button("Add and select deadline").click();
  await expect(deadlines.locator('[aria-pressed="true"]')).toContainText("Ship the first milestone");
  await shot("deadlines");
  await p.setViewportSize({ width: 360, height: 740 });
  await fits(deadlines);
  await shot("deadlines-phone");
  await button("Close deadlines").click();
  await expect(deadlines).toBeHidden();

  await p.setViewportSize({ width: 1440, height: 940 });
  await button("Customize Home").click();
  await button("Edit on Home").click();
  await button("Preview devices").click();
  await button("Edit layout").click();
  const preview = p.frameLocator('iframe[title="Home draft preview"]');
  await preview.locator("[data-live-id]").first().press("Shift+ArrowDown");
  await expect(p.locator(".hp-editor").getByRole("button", { name: "Undo change" })).toBeEnabled();
  await button("Back to editing").click();
  const confirm = p.getByRole("dialog", { name: "Discard unsaved device changes?" });
  await fits(confirm);
  await expect(confirm.getByRole("listitem")).toHaveCount(1);
  await expect(button("Keep editing")).toBeFocused();
  await shot("unsaved");
  await p.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(p.locator(".hp-preview")).toBeVisible();
  await button("Back to editing").click();
  await p.setViewportSize({ width: 360, height: 740 });
  await fits(confirm);
  await shot("unsaved-phone");
  await button("Discard changes").click();
  await expect(p.locator(".hp-preview")).toBeHidden();
  assert.deepEqual(await layouts(), initial);
  console.log("Deadline, device draft, cancel, discard, keyboard focus and layout isolation passed.");
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
