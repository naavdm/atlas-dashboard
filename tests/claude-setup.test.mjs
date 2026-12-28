import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { moduleAt } from "./modules.mjs";
const { helperCommand, claudeSetup } = await moduleAt("src/claude-setup.ts");

test("Windows uses a Node command with a literal forward-slash helper path", () => {
  const cmd = helperCommand("C:\\Program Files\\Atlas Dashboard\\claude-statusline.mjs", null, true);
  assert.equal(cmd, "node 'C:/Program Files/Atlas Dashboard/claude-statusline.mjs'");
  assert.equal(helperCommand("D:\\It's here\\helper.mjs", null, true), 'node "D:/It\'s here/helper.mjs"');
  assert.equal(helperCommand("D:\\$HOME\\helper.mjs", null, true), "node 'D:/$HOME/helper.mjs'");
  assert.throws(() => helperCommand("D:\\It's $HOME\\helper.mjs", null, true));
  assert.throws(() => helperCommand("a\nb", null, false));
});

test("The Linux command runs the standalone helper from a directory with spaces and quotes",
  { skip: process.platform === "win32" }, async (t) => {
    const home = await mkdtemp(join(tmpdir(), "Atlas 'test' $HOME "));
    t.after(() => rm(home, { recursive: true, force: true }));
    const helper = join(home, "claude-statusline.mjs");
    await writeFile(helper, await readFile("claude-statusline.mjs"));
    for (const desktop of [true, false]) {
      const prep = await claudeSetup(home, helper, desktop);
      assert.equal(prep.status, "new");
      const cmd = 'printf \'%s\' "$rawJson" | ' + prep.command + ' --quiet || true';
      const rawJson = JSON.stringify({
        rate_limits: { seven_day: { used_percentage: desktop ? 21 : 47, resets_at: Math.floor(Date.now()/1000) + 3600 } },
        secret: "not kept",
      });
      const result = spawnSync("/bin/sh", ["-c", cmd], {
        cwd: home, encoding: "utf8", env: { HOME: home, PATH: process.env.PATH, rawJson },
      });
      assert.equal(result.status, 0);
      assert.equal(result.stdout, "");
      const saved = await readFile(join(home, ".atlas-local/claude-quota.json"), "utf8");
      assert(!saved.includes("not kept"));
      assert.equal(JSON.parse(saved).windows[0].used, desktop ? 21 : 47);
    }
  });

test("Preparation only classifies settings and never returns user fields or existing commands", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "atlas-prep-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const folder = join(home, ".claude");
  const file = join(folder, "settings.json");
  const helper = join(home, "helper.mjs");
  await writeFile(helper, "");
  await mkdir(folder);
  const inspect = () => claudeSetup(home, helper, true);
  const command = (await inspect()).command;
  for (const [contents, status] of [
    ["{}", "new"], ['{"token":"private"}', "merge"], ["{", "unknown"], ["[]", "unknown"],
    [" ".repeat(262145), "unknown"], ['{"statusLine":null}', "custom"],
    [JSON.stringify({ statusLine: { type: "command", command: "private" } }), "custom"],
    [JSON.stringify({ statusLine: { type: "command", command: command + " --context" } }), "installed"],
  ]) {
    await writeFile(file, contents);
    const result = await inspect();
    assert.equal(result.status, status);
    assert.deepEqual(Object.keys(result).sort(), ["command", "preparedAt", "status", "windows"]);
    assert.equal(result.command, command);
    assert.equal(await readFile(file, "utf8"), contents);
  }
  if (process.platform !== "win32") {
    await rm(file);
    await symlink(helper, file);
    assert.equal((await inspect()).status, "unknown");
  }
  await assert.rejects(claudeSetup(home, join(home, "missing"), true));
});
