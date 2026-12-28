// Linux only. All application/browser profiles are disposable. No external page requests.
// The chat site is an in-memory DOM fixture. Its host grant is preselected for the test
// copy to avoid automating a real browser permission dialog.
const { chromium } = require("@playwright/test");
const { run, assert, expect, scratch } = require("./harness.cjs");
const { join, resolve, dirname } = require("node:path");
const { mkdir, cp, readFile, writeFile, chmod, readdir } = require("node:fs/promises");
const { execFileSync } = require("node:child_process");
const dist = resolve(__dirname, "../dist");
const profile = join(scratch, ".config", "google-chrome-for-testing");
const ext = join(scratch, "tested", "chatgpt");
const host = join(dirname(ext), "bridge-host.mjs");
const thread = crypto.randomUUID(),
  title = "Design review",
  url = "https://chatgpt.com/c/" + thread;
const fixture =
  '<!doctype html><meta charset="utf-8"><title>Design review</title><body><main></main><textarea id="prompt-textarea"></textarea><button data-testid="send-button">Send</button><script>' +
  `window.hits=0;
  window.add=(role,body)=>{
   const item=document.createElement("section");item.dataset.messageAuthorRole=role; item.dataset.messageId=crypto.randomUUID();
   const text=document.createElement("div");text.className=role==="user"?"whitespace-pre-wrap":"markdown";text.textContent=body;item.append(text);document.querySelector("main").append(item);return item;
  };
  window.start=()=>{add("user","Original user message");const a=add("assistant","The original saved reply.");
   a.insertAdjacentHTML("afterbegin",'<details><div class="markdown">Private reasoning must stay hidden</div></details>');};
  start();
  document.querySelector("button").onclick=()=>{
    hits++; const input=document.querySelector("#prompt-textarea");add("user",input.isContentEditable?input.innerText:input.value);input.innerHTML="";input.value="";
    const stop=document.createElement("button");stop.dataset.testid="stop-button";stop.textContent="Stop";document.body.append(stop);
    window.finish=()=>{stop.remove();add("assistant","The requested review is ready.");};
  };` +
  "</script>";
const inCall = process.argv.includes("--in-call");
const voiceQA = require("./assistant-in-call.cjs");
const voiceEnv = inCall ? {NODE_OPTIONS:require("./harness.cjs").preload("assistant-live-fixture.mjs")} : {};
const voiceProvider = inCall ? {WORKSPACE_ATLAS_REALTIME_API_KEY:"fixture-only"} : {};
run(
  async ({ companyId, p, root, stop, start, post, get, ep, visit, button, label, shot }) => {
    await mkdir(dirname(ext), { recursive: true, mode: 0o700 });
    await cp(join(dist, "chatgpt"), ext, { recursive: true });
    await cp(join(dist, "bridge-host.mjs"), host);
    const manifest = JSON.parse(await readFile(join(ext, "manifest.json")));
    assert.deepEqual(manifest.optional_host_permissions, ["https://chatgpt.com/*"]);
    assert.equal(manifest.host_permissions, undefined);
    manifest.host_permissions = manifest.optional_host_permissions;
    delete manifest.optional_host_permissions;
    await writeFile(join(ext, "manifest.json"), JSON.stringify(manifest));
    const env = {
      PATH: process.env.PATH,
      HOME: scratch,
      XDG_CONFIG_HOME: join(scratch, ".config"),
      XDG_CACHE_HOME: join(scratch, ".cache"),
      LANG: "C.UTF-8",
    };
    const ctx = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      env,
      args: [
        "--disable-extensions-except=" + ext,
        "--load-extension=" + ext,
        "--no-proxy-server",
        "--host-resolver-rules=MAP * ~NOTFOUND",
      ],
    });
    try {
      const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker", { timeout: 12000 }));
      const id = new URL(worker.url()).host;
      const cfg = await readdir(env.XDG_CONFIG_HOME).catch(() => []);
      console.log("Test browser configuration", cfg);
      const api = ep("assistant");
      const project = (
        await post(ep("projects"), {
          requestId: crypto.randomUUID(),
          expectedRevision: 0,
          previous: null,
          action: "saveProject",
          project: {
            name: "Studio",
            repository: "",
            cover: null,
            color: "iris",
            release: "Beta",
            target: null,
            milestones: [],
            links: [],
          },
        })
      ).projects[0].id;
      await writeFile(
        join(root, "assistant-providers.json"),
        JSON.stringify({ ...voiceProvider, ATLAS_ASSISTANT_WORKSPACE: companyId, ATLAS_ASSISTANT_BROWSER_ID: id }),
        { mode: 0o600 },
      );
      await stop();
      await start(join(dist, "server.mjs"));
      assert((await get(api)).config.bridge);
      for (const name of ["testing"]) {
        execFileSync(process.execPath, [host, "--install", name, id], { env });
      }
      const aborts = [];
      await ctx.route("https://**/*", (route) => {
        if (route.request().url() === url) return route.fulfill({ contentType: "text/html", body: fixture });
        aborts.push("blocked");
        return route.abort();
      });
      const chat = await ctx.newPage();
      await chat.goto(url);
      const popup = await ctx.newPage();
      await popup.goto("chrome-extension://" + id + "/popup.html");
      await chat.bringToFront();
      const ask = (action, write = false) =>
        popup.evaluate(
          async ({ action, write, thread, title }) =>
            chrome.runtime.sendMessage({ type: "popup", action, expected: { thread, title }, write }),
          { action, write, thread, title },
        );
      const probe = await ask("inspect");
      assert.equal(probe.target?.thread, thread);
      const granted = await ask("offer", true);
      if (!granted.ok) {
        console.log(
          "Native host check",
          await worker.evaluate(
            () =>
              new Promise((r) => {
                const port = chrome.runtime.connectNative("local.atlas.chatgpt");
                port.onMessage.addListener((m) => {
                  r(m.type);
                  port.disconnect();
                });
                port.onDisconnect.addListener(() => r(chrome.runtime.lastError?.message || "closed"));
                setTimeout(() => r("timed out"), 2500);
              }),
          ),
        );
      }
      assert(granted.ok, granted.error);
      await expect.poll(async () => (await get(api + "/browser")).offers.length).toBe(1);
      assert.equal((await get(api)).browser?.length ?? 0, 0);
      if(inCall) await voiceQA.simulate(p);
      await visit("/#projects/Studio");
      await button("Atlas assistant").click();
      await button("Agent work").click();
      await p
        .getByText(/^Browser chats/)
        .first()
        .click();
      await button("Find offered chats").click();
      await button("Link with approved prompts").click();
      await expect
        .poll(async () => (await get(api)).browser?.[0]?.output, { timeout: 10000 })
        .toBe("The original saved reply.");
      assert(!JSON.stringify(await get(api)).includes("Private reasoning"));
      await expect(p.getByText("The original saved reply.", { exact: true })).toBeVisible();
      await shot("reply");
      const input = p.getByLabel(/Request for ChatGPT/);
      const prompt = "Review the navigation. Keep existing routes.";
      if(inCall) await voiceQA.inCall({p,button,shot,channel:"chatgpt",prompt});
      else {
        await input.fill(prompt);
        await button("Create draft").click();
      }
      const saved = async () => (await get(api)).jobs[0];
      await expect.poll(async () => (await saved())?.status).toBe("draft");
      assert.equal(await chat.evaluate(() => window.hits), 0);
      await button("Approve & send").scrollIntoViewIfNeeded();
      await shot("approval");
      await button("Approve & send").click();
      await expect.poll(async () => (await saved()).status, { timeout: 13000 }).toBe("running");
      assert.equal(await chat.evaluate(() => window.hits), 1);
      if(inCall) await voiceQA.continueCall({p,button});
      await button("Conversation").click();
      await label("Message action").selectOption("decision");
      await label("Message").fill("Keep the previous logo");
      await button("Send message").click();
      await expect(p.getByRole("log")).toContainText("Keep the previous logo");
      // Switch the service while a response is still generating. A fresh worker
      // registration must reconcile the original turn without resending the draft.
      await stop();
      await start(join(dist, "server.mjs"));
      await worker.evaluate(() => chrome.alarms.create("reconnect", { when: Date.now() + 250 }));
      await expect.poll(async () => (await get(api + "/browser")).offers.length, { timeout: 12000 }).toBe(1);
      await expect.poll(async () => (await saved()).status, { timeout: 12000 }).toBe("running");
      await chat.evaluate(() => window.finish());
      await expect.poll(async () => (await saved()).status, { timeout: 13000 }).toBe("completed");
      const receipt = await saved();
      assert.equal(receipt.output, "The requested review is ready.");
      assert.equal(
        receipt.browser.turn,
        await chat.locator("[data-message-author-role=user]").last().getAttribute("data-message-id"),
      );
      assert.equal(
        receipt.browser.answer,
        await chat.locator("[data-message-author-role=assistant]").last().getAttribute("data-message-id"),
      );
      await p.reload();
      await button("Atlas assistant").click();
    if(inCall) await button("More details").click();
      await button("Agent work").click();
      await p.locator("blockquote").last().scrollIntoViewIfNeeded();
      await shot("completed");
      await chat.evaluate(() => {
        window.add("user", "Next unrelated question");
        window.add("assistant", "A different answer.");
      });
      await expect
        .poll(async () => (await get(api)).browser[0].output, { timeout: 10000 })
        .toBe("A different answer.");
      assert.equal((await saved()).output, receipt.output);
      const first = (await get(api)).browser[0];
      const duplicate = { type: "draft", browser: first.grant, project, prompt, minutes: 30 };
      await post(
        api,
        { id: crypto.randomUUID(), revision: (await get(api)).revision, command: duplicate },
        409,
      );
      const mutate = async (command, expected = 200) =>
        post(api, { id: crypto.randomUUID(), revision: (await get(api)).revision, command }, expected);
      const review = ({ id, digest }, action) => mutate({ type: "work", id, digest, action });
      const find = async (prompt) => (await get(api)).jobs.find((j) => j.prompt === prompt);
      const blocked = "Skip this if I have a draft.";
      await chat.locator("textarea").fill("My unsent text");
      await mutate({ ...duplicate, prompt: blocked });
      const conflict = await find(blocked);
      await review(conflict, "approve");
      await expect.poll(async () => (await find(blocked)).status, { timeout: 13000 }).toBe("uncertain");
      assert.equal(await chat.locator("textarea").inputValue(), "My unsent text");
      assert.equal(await chat.evaluate(() => window.hits), 1);
      await mutate({ type: "untrack", id: conflict.id, digest: conflict.digest, acknowledge: true });
      await chat.locator("textarea").fill("");
      await post(api + "/browser/read", { grant: first.grant });
      const changed = "Review the earlier answer.";
      await mutate({ ...duplicate, prompt: changed });
      const previous = await find(changed);
      await chat.evaluate(() => {
        window.add("user", "Another question");
        window.add("assistant", "The context changed.");
      });
      await expect
        .poll(async () => (await get(api)).browser[0].output, { timeout: 10000 })
        .toBe("The context changed.");
      await mutate({ type: "work", id: previous.id, digest: previous.digest, action: "approve" }, 409);
      await review(previous, "discard");
      const duplicateTab = await ctx.newPage();
      await duplicateTab.goto(url);
      await expect
        .poll(async () => (await get(api)).browser[0].state, { timeout: 10000 })
        .toBe("unavailable");
      await duplicateTab.close();
      await chat.bringToFront();
      await stop();
      await start(join(dist, "server.mjs"));
      await worker.evaluate(() => chrome.alarms.create("reconnect", { when: Date.now() + 150 }));
      await expect.poll(async () => (await get(api + "/browser")).offers.length, { timeout: 12000 }).toBe(1);
      await expect
        .poll(async () => (await get(api)).browser[0].output, { timeout: 12000 })
        .toBe("The context changed.");
      assert.equal((await find(prompt)).output, receipt.output);
      assert.equal((await find(blocked)).status, "untracked");
      await chat.evaluate(() => {
        const input = document.createElement("div");
        input.id = "prompt-textarea";
        input.contentEditable = "true";
        input.innerHTML = "<p><br></p>";
        document.querySelector("textarea").replaceWith(input);
      });
      const rich = "Review the new context.";
      await mutate({ ...duplicate, prompt: rich });
      await review(await find(rich), "approve");
      await expect.poll(async () => (await find(rich)).status, { timeout: 13000 }).toBe("running");
      await chat.evaluate(() => window.finish());
      await expect.poll(async () => (await find(rich)).status, { timeout: 13000 }).toBe("completed");
      assert.equal(await chat.evaluate(() => window.hits), 2);
      await chat.bringToFront();
      await ask("forget");
      await expect.poll(async () => (await get(api + "/browser")).offers.length).toBe(0);
      await post(
        api,
        {
          id: crypto.randomUUID(),
          revision: (await get(api)).revision,
          command: { ...duplicate, prompt: "Try after revocation." },
        },
        409,
      );
      assert.equal(await chat.evaluate(() => window.hits), 2);
      console.log(
        "Real Chrome native extension and local socket passed, with a preselected ChatGPT origin and synthetic page. One exact click per approved message in textarea and rich text, concurrent conversation, original reply, unrelated update, draft protection, stale approval, duplicate tabs, restart, duplicate refusal and revocation.",
      );
    } finally {
      await ctx.close();
    }
  },
  { initialServer: join(dist, "server.mjs"), linuxHome: true, env: { ...voiceEnv, ATLAS_CHATGPT_BROWSER: "1" } },
);
