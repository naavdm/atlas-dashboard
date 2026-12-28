import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { assistantNames, clientConfig, helperFolder } = await moduleAt("src/shared/assistant-client.ts");
function server(client, folder, project) {
  const cfg = clientConfig(client, folder, project);
  const name = project ? "atlas" : "atlas-setup";
  if (client === "Codex" || client === "Hermes") {
    assert(
      cfg.startsWith(client === "Codex" ? "[mcp_servers." + name + "]" : "mcp_servers:\n  " + name + ":"),
    );
    assert(cfg.includes('"node"'));
    return { command: "node", args: JSON.parse(cfg.match(/args(?: =|:) (.*)$/)[1]) };
  }
  const doc = JSON.parse(cfg);
  return (doc.mcpServers ?? doc.mcp?.servers)[name];
}
test("setup helper config always exposes only two stateless tools and one absolute path argument", () => {
  for (const client of assistantNames) {
    for (const dir of [String.raw`C:\Atlas Files`, "/home/My Tools/", "/home/solo/専用"]) {
      const path = helperFolder(dir);
      assert.deepEqual(server(client, dir), { command: "node", args: [path + "atlas-mcp.mjs", "--setup"] });
      assert(!clientConfig(client, dir).includes("--context"));
      const file = "atlas-project-abc12345.json";
      for (const access of ["read", "progress", "tasks", "both"]) {
        const args = [path + "atlas-mcp.mjs", "--context", path + file];
        if (access !== "read") args.push("--propose", access);
        assert.deepEqual(server(client, dir, { name: file, access }), { command: "node", args });
      }
    }
  }
});
test("reject links, variable expansion, relative, UNC and control text in file locations", () => {
  for (const dir of [
    "../../../home",
    "~/User",
    "abc/file",
    "/home/$USER",
    "/x\nconfig",
    "/tmp/../conf",
    "C:\\Tools\\atlas-mcp.mjs",
    "C:\\Users\\%USER%",
    "\\\\other\\folder",
    "//other/tool",
    "javascript:print()",
    "D:/Apps/path?",
    "/tmp/\u202eover",
    "https://elsewhere/file",
  ]) {
    for (const client of assistantNames) assert.equal(clientConfig(client, dir), undefined);
  }
  assert.equal(helperFolder("C:\\Program Files\\Atlas"), "C:/Program Files/Atlas/");
  assert.equal(helperFolder("/tmp"), "/tmp/");
  assert.equal(helperFolder(""), "/absolute/path/");
});
