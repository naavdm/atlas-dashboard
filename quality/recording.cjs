// No SDK calls or account access. This exercises the very file downloaded by a user.
const { run, expect, assert, scratch } = require("./harness.cjs");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { check } = require("./audit.cjs");
const home = mkdtempSync(join(scratch, "private-"));
const marker = "HIDDEN-FIXTURE-CONTENT";
const response = {
  object: "response",
  id: "resp_" + marker,
  model: "Recorded",
  created_at: Math.floor(Date.now() / 1000),
  output: [marker],
  usage: { total_tokens: 177, input_tokens: 124, output_tokens: 53 },
};
const project = 'Data "bridge" <Atlas>';
const name = "OpenAI · Node recorder";
run(
  async ({ p, visit, button, label, shot, ep, get, restart }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    await visit("/#integrations");
    await label("Find integration").fill("OpenAI recorder");
    await button("Connect OpenAI usage file").click();
    await button("Node.js app").click();
    const link = button("Download recorder");
    await p.route(
      "**/atlas-usage.mjs",
      (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<html>Unavailable</html>" }),
      { times: 1 },
    );
    await link.click();
    await p.getByText(/Couldn.t load the helper/).waitFor();
    const event = p.waitForEvent("download");
    await link.click();
    const helper = await event;
    assert.equal(helper.suggestedFilename(), "atlas-usage.mjs");
    const file = join(home, "atlas-usage.mjs");
    await helper.saveAs(file);
    assert.deepEqual(readFileSync(file), readFileSync(join(__dirname, "../dist/web/atlas-usage.mjs")));
    const tag = label("Project label · optional"),
      example = label("Node recorder example");
    await tag.fill("Bearer FAKE_TOKEN_TEST_001");
    await expect(button("Copy example")).toBeDisabled();
    assert(!(await example.inputValue()).includes("FAKE_TOKEN"));
    await tag.fill(project);
    await tag.press("Enter");
    await expect(example).toBeFocused();
    const snippet = await example.inputValue();
    const suffix = JSON.stringify({ project }).replaceAll("<", "\\u003c");
    assert.equal(
      snippet,
      'import { recordUsage } from "./atlas-usage.mjs";\n\nawait recordUsage("openai", response, ' +
        suffix +
        ");",
    );
    await p.setViewportSize({ width: 320, height: 680 });
    await tag.scrollIntoViewIfNeeded();
    await shot("recorder-320");
    for (const size of [320, 390, 1440]) {
      await p.setViewportSize({ width: size, height: size < 500 ? 740 : 940 });
      await expect
        .poll(() =>
          p.evaluate(() =>
            [document.documentElement, ...document.querySelectorAll("[role=dialog]")].every(
              (e) => e.clientWidth >= e.scrollWidth - 1,
            ),
          ),
        )
        .toBe(true);
      assert.deepEqual(
        (await check(p)).filter((e) => ["critical", "serious"].includes(e.impact)),
        [],
      );
    }
    await example.scrollIntoViewIfNeeded();
    await shot("recorder");
    await button("Connect and check").click();
    await button("Manage " + name).waitFor();
    await p
      .getByText(/Waiting for a first recording/)
      .first()
      .waitFor();
    const program =
      'import {homedir} from "node:os";import {resolve} from "node:path";if(resolve(homedir())!==resolve(process.cwd()))process.exit(3);const response=JSON.parse(process.argv[1]);\n' +
      snippet;
    for (let i = 0; i < 2; i++)
      execFileSync(process.execPath, ["--input-type=module", "-e", program, JSON.stringify(response)], {
        cwd: home,
        env: {
          HOME: home,
          USERPROFILE: home,
          TEMP: home,
          TMP: home,
          SystemRoot: process.env.SystemRoot,
          PATH: process.env.PATH,
        },
      });
    await button("Refresh " + name).click({ timeout: 30000 });
    await p
      .getByText(/1 recorded API response/)
      .first()
      .waitFor();
    const one = await get(ep("connections"));
    assert.equal(one.sources.length, 1);
    assert.equal(one.sources[0].config.target, "recorder");
    assert(!JSON.stringify(one).includes(marker));
    writeFileSync(join(home, ".atlas-usage", "openai.json"), JSON.stringify({ response, project }));
    await label("Find integration").fill("OpenAI");
    await button("Connect OpenAI usage file").click();
    await expect(button("Node.js app")).toHaveCount(0);
    await p.getByText(/Node.js recorder already connected/).waitFor();
    await button("Connect and check").click();
    await button("Manage OpenAI usage file").waitFor();
    // Keep the tab alive so the history can discover a new server version
    // while the scheduler still remembers the pre-restart summary.
    await restart();
    await visit("/#usage");
    await p.getByText("177", { exact: true }).first().waitFor({ timeout: 30000 });
    await expect
      .poll(async () => (await get(ep("connections"))).sources.filter((s) => s.data?.usage.length).length, {
        timeout: 20000,
      })
      .toBe(2);
    await expect(p.getByText(/awaiting refresh/)).toHaveCount(0);
    await expect(p.getByText("177", { exact: true }).first()).toBeVisible();
    assert(!(await p.locator("body").innerText()).includes(marker));
    const sources = (await get(ep("connections"))).sources;
    assert.deepEqual(
      sources.map((s) => s.data.usage[0].project),
      [project, project],
    );
    assert.equal(sources[0].data.usage[0].id, sources[1].data.usage[0].id);
    await shot("usage");
    console.log(
      "Actual downloaded helper verified. Offline recording and retry, missing input, overlapping JSON, restart and three responsive axe checks passed.",
    );
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
