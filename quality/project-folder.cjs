// Real renderer and sandbox preload. The intercepted desktop origin uses an
// isolated loopback workspace. Only the OS chooser and Electron IPC are mocked.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
const { run, expect, assert } = require("./harness.cjs");
const hash = (s) => createHash("sha256").update(s).digest("hex");
const home = "https://atlas.invalid/";
const picker = "#projects/import%2Fdirectory";
const raw = "C:\\Users\\PrivateUser\\Space\\Blue Engine";
const key = hash("c:/users/privateuser/space/blue engine");

run(async ({ p, url, visit, ready, button, label, shot, get, ep, restart }) => {
  const { moduleAt } = await import("../tests/modules.mjs");
  const { projectFolderPicker } = await moduleAt("src/desktop-project.ts");
  const frame = {
    get url() {
      return p.url();
    },
  };
  const sender = { mainFrame: frame };
  const win = { webContents: sender, isFocused: () => true, isDestroyed: () => false };
  let input;
  let calls = 0;
  let preview = false;
  const posts = [];
  const choose = projectFolderPicker(win, async () => {
    calls++;
    if (input === "error") throw Error(raw);
    return { canceled: input == null, filePaths: [input] };
  });
  const projects = async () => (await get(ep("todos"))).projects || [];
  const modal = p.getByRole("dialog");
  await p.exposeFunction("chooseFixture", (channel, ...args) => {
    assert.equal(channel, "atlas-project-folder");
    assert.equal(args.length, 0);
    return choose({ sender, senderFrame: frame });
  });
  const preload = readFileSync(join(__dirname, "../desktop/preload.cjs"), "utf8");
  await p.addInitScript({
    content:
      "(function(require) {\n" +
      preload +
      "\n})(() => ({" +
      "contextBridge:{exposeInMainWorld(name, value){window[name] = value}}," +
      "ipcRenderer:{on(){}, send(){}, invoke:(...args) => window.chooseFixture(...args)}" +
      "}));",
  });
  await visit("/" + picker);
  await expect(label("Local directory")).toBeVisible();
  await expect(button("Choose folder")).toHaveCount(0);
  assert(await p.evaluate(() => !window.atlasProjectFolder));
  await p.route("https://atlas.invalid/**", async (route) => {
    const req = route.request();
    const target = new URL(req.url());
    const body = req.postDataBuffer();
    if (body) posts.push(body.toString());
    const reply = await fetch(url + target.pathname + target.search, {
      method: req.method(),
      // Forward the renderer's actual version through this test-only desktop bridge.
      headers: {
        Origin: url,
        "Content-Type": "application/json",
        ...(req.method() === "POST" ? { "X-Atlas-Client": req.headers()["x-atlas-client"] || "" } : {}),
      },
      redirect: "manual",
      body,
    });
    let bytes = Buffer.from(await reply.arrayBuffer());
    if (preview && target.pathname === "/")
      bytes = Buffer.from(bytes.toString().replace("<html ", '<html data-atlas-preview="true" '));
    await route.fulfill({
      status: reply.status,
      contentType: reply.headers.get("content-type") || "application/octet-stream",
      body: bytes,
    });
  });
  preview = true;
  await p.goto(home + picker);
  await ready();
  await expect(label("Local directory")).toBeVisible();
  await expect(button("Choose folder")).toHaveCount(0);
  preview = false;
  await p.goto(home + "#projects");
  await p.reload();
  await ready();
  await button("Import project").click();
  await expect(button("Choose folder")).toBeVisible();
  await expect(label("Or paste a folder path")).toBeVisible();
  await expect(modal).toContainText("shared computer");
  assert.equal(await p.evaluate(() => window.atlasProjectFolder.choose()), "unavailable");
  await button("Choose folder").evaluate((el) => el.click());
  await expect(modal.getByRole("alert")).toContainText("unavailable");
  assert.equal(calls, 0);
  input = "error";
  await button("Choose folder").click();
  await expect.poll(() => calls).toBe(1);
  await expect(modal.getByRole("alert")).toContainText("unavailable");
  await expect(modal).not.toContainText("PrivateUser");
  input = raw;
  await button("Choose folder").focus();
  await p.keyboard.press("Enter");
  await expect(label("Directory label")).toHaveValue("Blue Engine");
  await expect(label("Project name")).toHaveValue("Blue Engine");
  await expect(modal).toContainText(key.slice(0, 8));
  await expect(label("Or paste a folder path")).toHaveCount(0);
  await shot("selection");
  input = null;
  await button("Change folder").click();
  await expect.poll(() => calls).toBe(3);
  await expect(label("Directory label")).toHaveValue("Blue Engine");
  await label("Directory label").fill("Development");
  await expect(label("Project name")).toHaveValue("Development");
  await label("Project name").fill(raw);
  await button("Create project").click();
  await expect(modal.getByRole("alert")).toContainText("without a folder path");
  await label("Project name").fill("Launch");
  await label("Directory label").fill("/home/privateuser/Studio");
  await button("Create project").click();
  await expect(modal.getByRole("alert")).toContainText("without a file path");
  await label("Directory label").fill("Development");
  await expect(label("Project name")).toHaveValue("Launch");
  assert.equal((await projects()).length, 0, "selection must not save");
  await button("Create project").click();
  await button("Edit project").click();
  const first = (await projects())[0];
  assert.deepEqual(first.directories, [{ key, label: "Development" }]);
  assert(!JSON.stringify(first).includes("Blue Engine"));
  await modal.locator("summary").filter({ hasText: "More repositories" }).click();
  input = raw;
  await button("Choose folder").click();
  await button("Link directory").click();
  await expect(modal.getByRole("alert")).toContainText("already linked");
  await button("Clear folder").click();
  await label("Or paste a folder path").fill("/home/privateuser/Studio");
  await label("Directory label").fill("Laptop");
  await button("Link directory").click();
  await expect(modal).toContainText("Laptop ·");
  assert.equal((await projects())[0].directories.length, 1, "edit must wait for Save");
  await button("Save project").click();
  await modal.waitFor({ state: "detached" });
  await restart();
  await p.reload();
  await ready();
  await expect(p.getByText("Directory · Laptop", { exact: false })).toBeVisible();
  assert.deepEqual((await projects())[0].directories, [
    { key, label: "Development" },
    { key: hash("/home/privateuser/Studio"), label: "Laptop" },
  ]);
  await p.goto(home + picker);
  await p.setViewportSize({ width: 680, height: 480 });
  await button("Choose folder").click();
  await expect(modal).toContainText("Already linked to Launch");
  assert(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
  await shot("compact");
  await p.keyboard.press("Escape");
  assert.equal((await projects()).length, 1);
  assert(!posts.join("").toLowerCase().includes("privateuser"));
  const stored = await p.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  assert(!stored.toLowerCase().includes("privateuser"));
  console.log(
    "Desktop picker fixture, trusted gestures, browser exclusion, cancel, alias, digest, edit and restart passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
