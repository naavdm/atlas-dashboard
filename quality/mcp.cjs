const { run, expect, assert, scratch } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { mkdtempSync, readFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { spawnSync } = require("node:child_process");
const home = mkdtempSync(join(scratch, "mcp-test-"));
run(
  async ({ p, visit, button, label, shot, get, ep, ready, restart }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    await visit("/#projects");
    await button("New project").click();
    await label("Project name").fill("Orbit");
    await label("Objective").fill("Sensitive task notes stay private.");
    await p.getByRole("combobox", { name: "Progress method" }).selectOption("agent");
    await button("Add milestone").click();
    await label("Milestone 1").fill("Production checks");
    await button("Save project").click();
    await p.locator(".project-reports > summary").click();
    await button("Connect an MCP client").click();
    const modal = p.getByRole("dialog");
    await expect(p.getByRole("combobox", { name: "Client permissions" })).toHaveValue("read");
    await p.getByText("Review exact snapshot", { exact: true }).click();
    const preview = label("Snapshot JSON");
    assert(!(await preview.inputValue()).includes("Production checks"));
    await p.getByLabel("Include milestone titles").check();
    await p.getByRole("combobox", { name: "Client permissions" }).selectOption("both");
    assert((await preview.inputValue()).includes("Production checks"));
    assert(!(await preview.inputValue()).includes("Sensitive"));
    await p.getByText("Review exact snapshot", { exact: true }).click();
    await shot("selection");
    const download = async (name) => {
      const [file] = await Promise.all([p.waitForEvent("download"), button(name).click()]);
      const path = join(home, file.suggestedFilename());
      await file.saveAs(path);
      return path;
    };
    const context = await download("Export project snapshot");
    const helper = await download("Download Node helper");
    assert.deepEqual(readFileSync(helper), readFileSync(resolve(__dirname, "../dist/web/atlas-mcp.mjs")));
    const proposal = JSON.parse(
      await p.getByRole("textbox", { name: "Example client configuration" }).inputValue(),
    ).mcpServers.atlas;
    assert.deepEqual(proposal.args.slice(-2), ["--propose", "both"]);
    const feed = await label("Local agent feed name").inputValue();
    const commands = [
      {
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          clientInfo: { name: "QA", version: "0.1" },
          capabilities: {},
        },
      },
      { method: "notifications/initialized" },
      {
        id: 2,
        method: "tools/call",
        params: { name: "atlas_propose_task", arguments: { title: "Check test data", priority: "high" } },
      },
      {
        id: 3,
        method: "tools/call",
        params: {
          name: "atlas_propose_progress",
          arguments: { percent: 42, summary: "Contract checked", evidence: ["Four validation checks"] },
        },
      },
    ];
    const sendProposal = () =>
      spawnSync(process.execPath, [helper, "--context", context, ...proposal.args.slice(-2)], {
        cwd: home,
        env: { HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot, TEMP: home, TMP: home },
        timeout: 10000,
        encoding: "utf8",
        input: commands.map((x) => JSON.stringify({ jsonrpc: "2.0", ...x })).join("\n") + "\n",
      });
    const child = sendProposal();
    assert.equal(child.status, 0, child.stderr.slice(-300));
    const result = child.stdout
      .trim()
      .split("\n")
      .map((v) => JSON.parse(v));
    assert.equal(result.length, 3);
    assert.equal(result[2].result.structuredContent.feed, feed);
    const frequency = p.getByRole("combobox", { name: "Check for proposals" });
    await expect(frequency).toHaveValue("0");
    await frequency.selectOption("5");
    await p.setViewportSize({ width: 320, height: 640 });
    await button("Connect proposal feed").click();
    await button("Refresh proposal feed").waitFor();
    await expect(modal).toContainText("Proposals only");
    assert.deepEqual(await check(p), []);
    assert(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
    await shot("mobile");
    await p.keyboard.press("Escape");
    await p.setViewportSize({ width: 1440, height: 940 });
    const before = await get(ep("todos"));
    assert.equal(before.items.length, 0);
    assert.equal(before.reports?.length ?? 0, 0);
    await button("All projects").click();
    await p.locator(".prv-filters").getByRole("button", { name: /Reports/ }).click();
    await expect(p.locator(".prv-detail")).toContainText("1 incoming report");
    await button("View inbox").click();
    await expect(p.locator("#setting-project-incoming")).toBeFocused();
    await p
      .getByText(/Orbit · MCP · Orbit · .+ · 42%/)
      .first()
      .click();
    await button("Add for review").click();
    await expect(label("Approved %")).toHaveValue("42");
    await button("All projects").click();
    await expect(p.locator(".prv-detail")).toContainText("1 report awaiting approval");
    await expect(button("View inbox")).toHaveCount(0);
    await button("Review reports").click();
    await label("Approved %").fill("40");
    await expect(p.locator(".pci-impact")).toContainText("→ 40%");
    await button("Approve").click();
    await p.getByText("40%", { exact: true }).first().waitFor();
    await visit("/#tasks/connected");
    await button("Copy to Tasks").click();
    await button("Create task").click();
    await button("Open copy").waitFor();
    // A real second proposal arrives after the last check. On restart
    // Atlas must pull it from the private file without a manual refresh.
    commands[3].params.arguments = { percent: 64, summary: "Build passed", evidence: ["Build result"] };
    assert.equal(sendProposal().status, 0);
    await restart();
    await p.reload();
    await ready();
    await visit("/#projects/Orbit");
    await p
      .getByText(/Orbit · MCP · Orbit · .+ · 64%/)
      .first()
      .waitFor();
    assert.equal((await get(ep("connections"))).sources[0].config.minutes, 5);
    const after = await get(ep("todos"));
    assert.equal(after.reports.length, 1);
    assert.equal(after.reports[0].approved, 40);
    assert.equal(after.items[0].title, "Check test data");
    assert.equal(after.items[0].project, "Orbit");
    console.log(
      "Downloaded companion, owner-reviewed data scope, mobile, proposal feed, manual approval, task copy and automatic proposal refresh after restart passed.",
    );
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
