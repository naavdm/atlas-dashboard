// Linux only. Run an extracted desktop build under a private Xvfb/D-Bus
// session. Never launch an installed profile with this test.
const { _electron, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const os = require("node:os");

async function verify() {
  assert(process.platform === "linux" && process.env.ATLAS_QA_DESKTOP === "isolated");
  const executablePath = fs.realpathSync(process.argv[2]);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-quota-"));
  const screenshots = process.env.ATLAS_QA_EVIDENCE;
  const env = {
    HOME: home,
    PATH: path.join(home, "bin") + ":/usr/bin:/bin",
    LANG: "C.UTF-8",
    DISPLAY: process.env.DISPLAY,
    DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
    XAUTHORITY: process.env.XAUTHORITY,
    NO_AT_BRIDGE: "1",
    GSETTINGS_BACKEND: "memory",
  };
  for (const kind of ["RUNTIME", "CACHE", "DATA", "CONFIG"]) {
    const dir = path.join(home, kind.toLowerCase());
    fs.mkdirSync(dir, { mode: 0o700 });
    env["XDG_" + kind + (kind === "RUNTIME" ? "_DIR" : "_HOME")] = dir;
  }
  fs.mkdirSync(path.join(home, "bin"), { mode: 0o700 });
  const file = path.join(home, "bin", "codex");
  const profile = path.join(home, "config", "Atlas Dashboard");
  const requests = path.join(home, "requests");
  const fixture = (used) => `#!/usr/bin/env node
const input=require("node:readline").createInterface({input:process.stdin});
input.on("line",line=>{
  const {id,method}=JSON.parse(line);
  if(id===1) console.log(JSON.stringify({id,result:{}}));
  if(id===2 && method==="account/rateLimits/read") {
    require("node:fs").appendFileSync(process.env.HOME+"/requests","x");
    if (${used} === -1) return console.log(JSON.stringify({id,error:{code:401,message:"private details"}}));
    console.log(JSON.stringify({id,result:{rateLimits:{limitId:"codex",primary:{windowDurationMins:300,resetsAt:Math.round(Date.now()/1000)+3600,usedPercent:${used}}}}}));
  }
});`;
  fs.writeFileSync(file, fixture(15), { mode: 0o700 });
  const readings = path.join(home, ".atlas-local");
  fs.mkdirSync(readings, { mode: 0o700 });
  fs.writeFileSync(
    path.join(readings, "claude-quota.json"),
    JSON.stringify({
      at: Date.now(),
      windows: [{ used: 5, minutes: 300, reset: Date.now() + 3600000 }],
    }),
    { mode: 0o600 },
  );
  if (screenshots) fs.mkdirSync(screenshots, { recursive: true });
  for (const restart of [false, true]) {
    const app = await _electron.launch({ executablePath, env, chromiumSandbox: true, timeout: 35000 });
    try {
      const p = await app.firstWindow({ timeout: 20000 });
      p.setDefaultTimeout(15000);
      const errors = [];
      p.on("pageerror", (error) => errors.push(error.message));
      const button = (name, root = p) => root.getByRole("button", { name, exact: typeof name === "string" });
      const screenshot = async (name) =>
        screenshots && p.screenshot({ path: path.join(screenshots, "native-" + name + ".png") });
      const ready = async () => p.locator("#atlas-launch").waitFor({ state: "hidden", timeout: 25000 });
      await ready();
      const flags = await app.evaluate(({ app, BrowserWindow, dialog }, file) => {
        const w = BrowserWindow.getAllWindows()[0];
        w.show();
        w.focus();
        const prefs = w.webContents.getLastWebPreferences();
        // Keep OS interactions deterministic. The application still handles
        // trusted clicks, sender validation, persistence and device changes.
        globalThis.quotaTest = { choices: 0, answers: [], decline: true };
        dialog.showOpenDialog = async () => {
          ++globalThis.quotaTest.choices;
          return { canceled: false, filePaths: [file] };
        };
        dialog.showMessageBox = async (_win, options) => {
          globalThis.quotaTest.answers.push(options.message);
          if (options.message.startsWith("Connect Codex") &&
              (!options.detail.endsWith(file) || options.buttons[options.defaultId] !== "Cancel"))
            throw new Error("Untrusted test installation or unsafe default");
          const response = globalThis.quotaTest.decline ? options.cancelId : 0;
          globalThis.quotaTest.decline = false;
          return { response };
        };
        return [
          app.commandLine.hasSwitch("no-sandbox"),
          prefs.sandbox,
          prefs.contextIsolation,
          prefs.nodeIntegration,
          app.getPath("userData"),
        ];
      }, file);
      assert.deepEqual(flags, [false, true, true, false, profile]);
      assert.equal(await p.evaluate(() => typeof window.require), "undefined");
      const dialog = p.getByRole("dialog", { name: "AI quota setup" });
      if (!restart) {
        await button(/Guide me through setup/).click();
        await button(/Build projects/).click();
        await button("Continue").click();
        await button("Continue").click();
        await button("Codex").click();
        await button("Quota setup").click();
        await expect(dialog).toBeVisible();
        const stamp = await p.evaluate(() => performance.timeOrigin);
        const enable = button("Connect Codex", dialog);
        await expect(enable).toBeVisible();
        assert.equal(await p.evaluate(() => window.atlasQuota.change()), "unavailable");
        assert.equal(await app.evaluate(() => globalThis.quotaTest.choices), 0);
        await screenshot("codex-connect");
        await enable.click();
        await expect(dialog).toContainText("Canceled.");
        assert.equal(await app.evaluate(() => globalThis.quotaTest.choices), 0);
        await expect(dialog).not.toContainText(home);
        assert(!fs.existsSync(path.join(profile, "integrations.json")));
        await enable.focus();
        await p.keyboard.press("Enter");
        const check = button("Check Codex limits", dialog);
        await expect(check).toBeVisible();
        assert(!fs.existsSync(requests));
        await check.click();
        await expect(dialog).toContainText("85% remaining");
        await screenshot("reading");
        await button("Disconnect Codex", dialog).click();
        await expect(enable).toBeVisible();
        fs.writeFileSync(file, fixture(-1));
        await button("Choose file manually", dialog).click();
        await expect(check).toBeVisible();
        assert.equal(await app.evaluate(() => globalThis.quotaTest.choices), 1);
        await check.click();
        await expect(dialog).toContainText("codex login status");
        await expect(dialog).not.toContainText("private details");
        await screenshot("codex-login");
        await button("Disconnect Codex", dialog).click();
        await expect(enable).toBeVisible();
        fs.writeFileSync(file, fixture(45));
        await enable.click();
        await expect(check).toBeVisible();
        await expect(dialog).not.toContainText("85% remaining");
        await check.click();
        await expect(dialog).toContainText("55% remaining");
        assert.equal(fs.readFileSync(requests, "utf8"), "xxx");
        await button("Claude Code", dialog).click();
        await button("Prepare status line", dialog).click();
        const code = dialog.getByLabel("Claude Code settings");
        await expect(code).toBeVisible();
        const config = await code.inputValue();
        const command = JSON.parse(config).statusLine.command;
        assert(command.startsWith("node "));
        assert(command.includes(path.join(path.dirname(executablePath), "resources/app/claude-statusline.mjs")));
        assert(!command.includes(executablePath));
        await button("Copy configuration", dialog).click();
        await expect(dialog).toContainText("Copied.");
        assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), config);
        assert(!fs.existsSync(path.join(home, ".claude/settings.json")));
        await screenshot("claude-helper");
        await button("Connect Claude Code", dialog).click();
        await button("Check Claude Code limits", dialog).click();
        await expect(dialog).toContainText("95% remaining");
        await screenshot("local");
        await button("Back to setup").click();
        await expect(button("Codex")).toHaveAttribute("aria-pressed", "true");
        assert.equal(await p.evaluate(() => performance.timeOrigin), stamp);
        // Activate the existing native menu command through Electron's menu
        // item, not an IPC or application-internal helper.
        await app.evaluate(({ Menu }) => {
          Menu.prototype.popup = function () {
            const entry = this.items.find((item) => item.label?.startsWith("Disconnect Claude Code"));
            if (entry) entry.click();
          };
        });
        await app.evaluate(({ BrowserWindow }) => {
          const contents = BrowserWindow.getAllWindows()[0].webContents;
          contents.sendInputEvent({ type: "keyDown", keyCode: ",", modifiers: ["control"] });
          contents.sendInputEvent({ type: "keyUp", keyCode: ",", modifiers: ["control"] });
        });
        await expect
          .poll(() => app.evaluate(() => globalThis.quotaTest.answers.at(-1)))
          .toBe("Disconnect Claude Code?");
        await button("Quota setup").click();
        await button("Claude Code", dialog).click();
        await expect(button("Connect Claude Code", dialog)).toBeVisible();
        assert.equal(await p.evaluate(() => performance.timeOrigin), stamp);
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(profile, "integrations.json"), "utf8")), {
          codex: file,
          claude: false,
        });
        console.log(
          "Sandboxed onboarding retained selection and page. Synthetic Codex discovery, manual file, sign-in guidance, dialog cancellation, keyboard and pointer consent, menu, fresh Codex and Claude readings passed.",
        );
      } else {
        const flags = await p.evaluate(
          async () => (await (await fetch("/api/companies")).json())[0].quotaSources,
        );
        assert.deepEqual(flags, { codex: true, claude: false });
        assert.equal(await p.evaluate(() => window.atlasQuota.change()), "unavailable");
        assert.equal(await app.evaluate(() => globalThis.quotaTest.choices), 0);
        console.log("After complete application restart the intended local reader was enabled.");
      }
      assert.deepEqual(errors, []);
    } finally {
      await app.close();
    }
  }
  fs.rmSync(home, { recursive: true, force: true });
}
verify().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
