const { run, expect, assert, scratch } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const home = mkdtempSync(scratch + "/claude-");
const file = home + "/.claude/settings.json";
const env = { ATLAS_USER_HOME: home, ATLAS_CLAUDE: "1" };

run(async ({ p, visit, button, shot, root, post, ep }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  // Keep the host clipboard untouched, including on the fallback path.
  await p.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async (text) => {
      if (window.deny) throw Error();
      window.copied = text;
    } },
  }));
  const requests = [];
  p.on("request", r => {
    if (/owner\/claude-(setup|quota)\//.test(r.url())) requests.push(r.method());
  });
  const modal = p.getByRole("dialog", { name: "AI quota setup" });
  const click = (name) => modal.getByRole("button", { name, exact: true }).click();
  const field = modal.getByLabel("Claude Code settings");
  await visit("/#integrations/quota");
  await click("Claude Code");
  await expect(button("Prepare status line")).toBeVisible();
  assert.deepEqual(requests, []);
  await click("Prepare status line");
  await expect(field).toBeVisible();
  const snippet = await field.inputValue();
  const generated = spawnSync("./atlas", ["--claude-setup"], {
    cwd: process.cwd(), env: { HOME: home, PATH: process.env.PATH }, encoding: "utf8",
  });
  assert.equal(generated.status, 0);
  assert.deepEqual(JSON.parse(snippet), JSON.parse(generated.stdout));
  await click("Copy configuration");
  await expect(modal).toContainText("Copied.");
  assert.equal(await p.evaluate(() => window.copied), snippet);
  assert.deepEqual(requests, ["POST"]);
  assert(!existsSync(file));
  await shot("configuration");
  await p.setViewportSize({ width: 390, height: 844 });
  await field.scrollIntoViewIfNeeded();
  await shot("phone");
  await p.setViewportSize({ width: 320, height: 650 });
  const fits = async () => assert(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await fits();
  await p.evaluate(() => { window.deny = true; });
  await click("Copy configuration");
  await expect(modal).toContainText("Copy the selected text");
  await expect(field).toBeFocused();
  assert(await field.evaluate(e => e.selectionStart === 0 && e.selectionEnd === e.value.length));

  mkdirSync(home + "/.claude");
  const original = JSON.stringify({ custom: "private do not echo" });
  writeFileSync(file, original);
  await click("Recheck settings");
  await expect(modal).toContainText("opening brace");
  const property = await field.inputValue();
  assert.deepEqual(JSON.parse("{" + property + "," + original.slice(1)), {
    ...JSON.parse(snippet), ...JSON.parse(original),
  });
  assert.equal(readFileSync(file, "utf8"), original);
  const existing = JSON.stringify({ statusLine: { type: "command", command: "secret custom command" } });
  writeFileSync(file, existing);
  await click("Recheck settings");
  await expect(modal).toContainText("Keep your current status line");
  await expect(field).toHaveCount(0);
  await expect(modal).not.toContainText("secret custom");
  const silent = modal.getByLabel("Silent helper");
  assert.match(await silent.inputValue(), /--quiet/);
  await silent.scrollIntoViewIfNeeded();
  await fits();
  await shot("preserve");
  assert.equal(readFileSync(file, "utf8"), existing);
  writeFileSync(file, "{");
  await click("Recheck settings");
  await expect(modal).toContainText("Check your settings manually");
  await expect(field).toHaveCount(0);
  await expect(silent).toHaveCount(0);
  await post(ep("claude-setup"), { action: "prepare", path: "other" }, 400);
  writeFileSync(file, snippet);
  writeFileSync(root + "/claude-quota.json", JSON.stringify({
    at: Date.now() - 15000, windows: [{ minutes: 300, used: 50, reset: Date.now() + 3600000 }],
  }), { mode: 0o600 });
  await click("Recheck settings");
  await expect(modal).toContainText("already in your status line");
  await p.setViewportSize({ width: 768, height: 940 });
  await click("Watch for a new reading");
  await expect(modal).toContainText("50% remaining");
  await expect(modal).not.toContainText("New quota reading verified");
  await click("Stop checking");
  await click("Watch for a new reading");
  await expect(button("Stop checking")).toBeVisible();
  // Feed the real status line helper synthetic input. The test server keeps
  // its workspace separate from its emulated home, unlike the launcher.
  const input = JSON.stringify({ rate_limits: {
    five_hour: { used_percentage: 26, resets_at: Math.floor(Date.now()/1000) + 3600 },
  }, unrelated: "private session" });
  const result = spawnSync("/bin/sh", ["-c", JSON.parse(generated.stdout).statusLine.command], {
    input, encoding: "utf8", env: { HOME: home, PATH: process.env.PATH }, cwd: home,
  });
  assert.equal(result.status, 0);
  const snap = readFileSync(home + "/.atlas-local/claude-quota.json", "utf8");
  assert(!snap.includes("private session"));
  writeFileSync(root + "/claude-quota.json", snap);
  await expect(modal).toContainText("New quota reading verified", { timeout: 13000 });
  await expect(modal).toContainText("74% remaining");
  await expect(button("Stop checking")).toHaveCount(0);
  await shot("verified");
  assert.deepEqual(await check(p), []);
  const n = requests.length;
  await p.waitForTimeout(5400);
  assert.equal(requests.length, n);
  assert.equal(readFileSync(file, "utf8"), snippet);
  console.log("New, merged, custom, unreadable and installed settings, clipboard fallback, fresh snapshot and stop passed.");
}, { env }).catch(e => { console.error(e); process.exitCode = 1; });
