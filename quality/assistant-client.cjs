const { run, assert, expect, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(
  async ({ p, visit, button, ready, shot }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    await p.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => {
            window.copied = text;
          },
        },
      }),
    );
    const external = [];
    p.on("request", (r) => {
      if (/^https?:/.test(r.url()) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(r.url()))
        external.push("external");
    });
    await visit();
    await p.getByRole("button", { name: /Set up Atlas with AI/ }).click();
    await ready();
    await button("Codex").click();
    await p.getByText("Use a local MCP client instead", { exact: true }).click();
    const clientInput = p.getByRole("textbox", { name: /Folder containing/ });
    await clientInput.fill("C:\\Atlas Tests\\atlas-mcp.mjs");
    await expect(p.getByRole("alert")).toContainText("full local folder path");
    await clientInput.fill("C:\\Atlas Tests");
    const area = p.getByRole("textbox", { name: "Client configuration", exact: true });
    const issues = {};
    for (const [client, fmt, re] of [
      ["Codex", "TOML", /\[mcp_servers\.atlas-setup\]/],
      ["Claude Code", "JSON", /mcpServers/],
      ["Hermes", "YAML", /mcp_servers:\n  atlas-setup:/],
      ["OpenClaw", "JSON", /"mcp":/],
      ["Another assistant", "JSON", /mcpServers/],
    ]) {
      await button(client).click();
      await expect(area).toHaveValue(re);
      const v = await area.inputValue();
      assert(v.includes("C:/Atlas Tests/atlas-mcp.mjs"));
      assert(v.includes("--setup") && !v.includes("--context"));
      await button("Copy " + fmt).click();
      await expect(button("Copied")).toBeVisible();
      assert.equal(await p.evaluate(() => window.copied), v);
      if (client === "Codex" || client === "Hermes") {
        for (const width of [1440, 320]) {
          await p.setViewportSize({ width, height: width > 600 ? 945 : 740 });
          await area.evaluate((el) => el.scrollIntoView({ block: "center" }));
          const dialog = p.getByRole("dialog", { name: "AI setup" });
          assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
          const id = client.toLowerCase() + "-" + width;
          issues[id] = await check(p);
          await shot(id);
        }
      }
    }
    await button("Copy setup prompt").click();
    await expect(button("Prompt copied")).toBeVisible();
    assert(!(await p.evaluate(() => window.copied)).includes("Atlas Tests"));
    assert(!(await p.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).includes("Atlas Tests"));
    assert.equal(external.length, 0);
    save("audit.json", issues);
    assert(
      !Object.values(issues)
        .flat()
        .some((e) => ["serious", "critical"].includes(e.impact)),
      JSON.stringify(issues),
    );
    console.log("Five client configurations, private path handling, copy and 320/1440 screens passed.");
  },
  { empty: true },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
