const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(async ({ p, visit, button, label, shot }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  await p.clock.install();
  await visit("/#settings/privacy");
  await p.getByLabel("Cover Atlas when I switch tabs").check();
  await p.getByLabel("Cover when idle").selectOption("1");
  await button("Configure with AI").click();
  const secret = "Draft task in memory only";
  const proposal = JSON.stringify({ version: 1, aims: ["plan"], create: { tasks: [{ title: secret }] } });
  await p.locator("#az-proposal").fill(proposal);
  const cover = async (hidden) => {
    await p.evaluate((v) => {
      Object.defineProperty(document, "hidden", { configurable: true, value: v });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  };
  await cover(true);
  const reveal = button("Reveal workspace");
  await expect(reveal).toBeVisible();
  await expect(p.locator("#az-proposal")).toBeHidden();
  await expect(p).toHaveTitle("Private · Atlas");
  assert(!(await p.evaluate((s) => JSON.stringify([localStorage, sessionStorage]).includes(s), secret)));
  await cover(false);
  await expect(reveal).toBeVisible();
  // Emulate an async confirmation that arrives after the cover opened.
  await p.evaluate(() => {
    const d = document.createElement("dialog");
    d.id = "after-cover";
    d.textContent = "A late private confirmation";
    document.body.appendChild(d);
    d.showModal();
  });
  await expect(p.locator("#after-cover")).toBeHidden();
  await expect(reveal).toBeFocused();
  await p.keyboard.press("Escape");
  await expect(reveal).toBeVisible();
  await shot("covered");
  await p.evaluate(() => {
    const d = document.querySelector("#after-cover");
    d.close();
    d.remove();
  });
  await reveal.click();
  await expect(p.locator("#az-proposal")).toBeVisible();
  await expect(p.locator("#az-proposal")).toHaveValue(proposal);
  await button("Review plan").click();
  await button("Edit records").click();
  await label("Task 1").fill("Unsaved work");
  await p.clock.fastForward(61000);
  await expect(reveal).toBeVisible();
  await expect(p.locator(".az-wizard")).toBeHidden();
  await expect(p.locator(".az-records")).toBeHidden();
  assert.deepEqual(
    (await check(p)).filter((e) => ["critical", "serious"].includes(e.impact)),
    [],
  );
  await reveal.click();
  await expect(label("Task 1")).toHaveValue("Unsaved work");
  await button("Cancel").click();
  await button("Exit setup").click();
  await button("Discard draft").click();
  await visit();
  await button("Edit appearance").click();
  const theme = label("Theme name");
  await theme.fill("Temporary change");
  await cover(true);
  await expect(reveal).toBeVisible();
  await expect(p.locator(".ap-editor")).toBeHidden();
  await cover(false);
  await p.keyboard.press("Shift+P");
  await expect(theme).toHaveValue("Temporary change");
  await button("Close appearance editor").click();
  console.log(
    "Privacy cover retained unsaved AI, nested record and appearance drafts, hid late dialogs and resisted Escape.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
