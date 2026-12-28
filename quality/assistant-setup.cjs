const { run, expect, assert, scratch, preload } = require("./harness.cjs");
const { createServer } = require("node:http");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { writeFile } = require("node:fs/promises");
const { join, resolve } = require("node:path");
const { once } = require("node:events");
const model = createServer(async (req, res) => {
  let body = "";
  for await (const part of req) body += part;
  const ready =
    req.url === "/v1/chat/completions" && req.headers.authorization === "Bearer temporary-local-test-key";
  calls.push({ ready, body: JSON.parse(body) });
  res.writeHead(ready ? 200 : 403, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      choices: [{ message: { content: "Draft the headline before lunch." } }],
      usage: { total_tokens: 39 },
    }),
  );
});
const calls = [];
async function main() {
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  const port = String(model.address().port);
  try {
    await run(
      async ({ p, visit, button, label, shot, stop, start, get, ep, companyId }) => {
        const api = ep("assistant");
        await visit("/");
        await button("Atlas assistant").click();
        await button("Set up voice").click();
        const guide = p.getByRole("region", { name: "Connect your first model" });
        await expect(guide).toContainText("./atlas --assistant-setup");
        assert.equal((await get(api)).config.setup.file, "absent");
        await p.evaluate(() =>
          Object.defineProperty(navigator, "clipboard", {
            value: {
              writeText: async (text) => {
                window.copied = text;
              },
            },
          }),
        );
        await button("Copy command").click();
        await expect(guide).toContainText("Command copied.");
        assert.equal(await p.evaluate(() => window.copied), "./atlas --assistant-setup");
        const layout = async (width, height, name) => {
          await p.setViewportSize({ width, height });
          await guide.evaluate((el) => el.scrollIntoView({ block: "start" }));
          await expect
            .poll(() =>
              guide.evaluate(
                (el) =>
                  el.scrollWidth <= el.clientWidth + 1 &&
                  el.closest(".aa-options").scrollWidth <= el.closest(".aa-options").clientWidth + 1,
              ),
            )
            .toBe(true);
          await shot(name);
        };
        await layout(1440, 940, "desktop");
        await layout(390, 844, "portrait");
        await layout(844, 390, "landscape");
        await p.evaluate(() => {
          navigator.clipboard.writeText = async () => {
            throw Error();
          };
        });
        await button("Copy command").click();
        await expect(guide).toContainText("Select the command above");
        await p.goto("about:blank");
        await stop();
        await writeFile(join(scratch, "assistant-setup-test"), "disposable", { mode: 0o600 });
        const result = await promisify(execFile)(
          "python3",
          ["-I", "-B", resolve(__dirname, "assistant-setup-terminal.py"), scratch, port],
          { cwd: resolve(__dirname, ".."), env: { PATH: process.env.PATH }, timeout: 90000 },
        );
        assert(result.stdout.includes("Terminal setup passed."));
        await start();
        const setup = await get(api);
        assert.equal(setup.config.setup.file, "matched");
        assert(setup.config.voice && setup.config.text.includes("studio-local"));
        assert(!setup.settings.voice && !setup.settings.text && !setup.settings.share);
        const privateData = async () => {
          const all = JSON.stringify([
            await get(api),
            await get("/api/workspace/atlas/owner/portable/" + companyId),
            await p.evaluate(() => [document.body.innerText, JSON.stringify(localStorage)]),
          ]);
          assert(!all.includes("temporary-local-test-key") && !all.includes("temporary-voice-test-key"));
        };
        assert.equal(calls.length, 0);
        await p.setViewportSize({ width: 1440, height: 940 });
        await visit("/");
        await button("Atlas assistant").click();
        await button("Set up voice").click();
        await expect(guide).toHaveCount(0);
        await p.getByText("Connection check", { exact: true }).click();
        await expect(p.getByText("Configured · off", { exact: true })).toHaveCount(2);
        await privateData();
        await shot("configured");
        await p.getByLabel(/Use studio-local/).check();
        await p.getByText("Daily limits", { exact: true }).first().click();
        await p.getByLabel(/Model requests per day/).fill("1");
        await button("Save preferences").click();
        await expect(label("Message")).toBeVisible();
        assert.equal(calls.length, 0);
        const ask = async (text) => {
          await label("Message").fill(text);
          await button("Send message").click();
        };
        await ask("Help me start a short announcement.");
        await expect(p.getByText("Draft the headline before lunch.", { exact: true })).toBeVisible();
        assert.equal(calls.length, 1);
        const [{ ready, body }] = calls;
        assert(ready && body.model === "studio-local" && body.store === false && body.messages.length === 2);
        assert(!JSON.stringify(body).includes("temporary-voice-test-key"));
        await privateData();
        const final = await get(api);
        assert(
          final.settings.text &&
            !final.settings.voice &&
            !final.settings.share &&
            final.settings.dailyText === 1,
        );
        assert.equal(final.usage.turns, 1);
        await shot("conversation");
        console.log("Guided setup passed.");
      },
      {
        linuxHome: true,
        env: { NODE_OPTIONS: preload("assistant-setup-fixture.mjs"), ATLAS_TEST_PORT: port },
      },
    );
  } finally {
    model.closeAllConnections();
    model.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
