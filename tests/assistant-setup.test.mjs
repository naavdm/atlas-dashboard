import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  stat,
  readFile,
  readdir,
  chmod,
  symlink,
  rm,
  rename,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
const { setupAssistant, problemText } = await moduleAt("src/assistant/first-run.ts");
const { loadProviderSetup, providerConfig } = await moduleAt("src/assistant/providers.ts");
const { blank } = await moduleAt("src/assistant/contracts.ts");
const voiceKey = "voice_fixture_local_0123",
  localKey = "local_fixture_for_setup";
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "atlas-first-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "assistant-providers.json"),
    id = uuid(),
    pointer = join(root, "workspace.json"),
    folder = join(root, id),
    journal = join(folder, "assistant.json");
  const identity = {
    id,
    name: "Studio",
    actor: "owner",
    issuePrefix: "LOCAL",
    createdAt: new Date().toISOString(),
    action: "workspace.created",
  };
  await mkdir(folder, { mode: 0o700 });
  const save = async (path, data) => writeFile(path, JSON.stringify(data), { mode: 0o600 });
  await save(pointer, identity);
  const run = async (entries = [], before = () => {}) => {
    const printed = [];
    await setupAssistant(
      root,
      async (label) => {
        printed.push(label);
        assert(entries.length, "Unexpected prompt");
        if (label.startsWith("Type SAVE")) await before();
        return entries.shift();
      },
      (text) => printed.push(text),
    );
    assert.equal(entries.length, 0);
    const screen = printed.join("\n");
    for (const secret of [voiceKey, localKey]) assert(!screen.includes(secret));
    return screen;
  };
  const empty = async () => assert.deepEqual((await readdir(root)).sort(), [id, "workspace.json"].sort());
  return { root, id, folder, journal, identity, save, file, pointer, run, empty };
}
for (const [choice, voice, where] of [
  ["1", true, "none"],
  ["2", false, "local"],
  ["3", false, "cloud"],
  ["4", true, "cloud"],
  ["5", true, "local"],
]) {
  test(
    "guided option " +
      choice +
      " round-trips through the production loader with only the intended destinations",
    async (t) => {
      const { run, root, id, file, folder } = await fixture(t);
      const answers = [choice];
      if (where !== "none") answers.push("studio/v1:stable");
      if (where === "local") answers.push("8787", choice === "2" ? "" : localKey);
      if (voice || where === "cloud") answers.push(voiceKey);
      answers.push("SAVE");
      assert.match(await run(answers), /Saved and checked locally/);
      assert.equal((await stat(file)).mode & 0o777, 0o600);
      const { values, issue } = await loadProviderSetup(root, false);
      assert(!issue);
      const cfg = providerConfig(id, false, values);
      assert.equal(cfg.live, voice ? voiceKey : "");
      assert.equal(cfg.key, where === "cloud" ? voiceKey : choice === "5" ? localKey : "");
      assert.equal(
        cfg.chat,
        where === "none"
          ? ""
          : where === "cloud"
            ? "https://api.openai.com/v1/chat/completions"
            : "http://127.0.0.1:8787/v1/chat/completions",
      );
      assert.deepEqual(cfg.config.agents, {});
      assert.equal(cfg.config.codex.length, 0);
      assert(!cfg.config.catalogue);
      assert.deepEqual(await readdir(folder), []);
      const other = providerConfig(uuid(), false, values);
      assert(!other.live && !other.chat && !other.key);
      assert(!JSON.stringify(cfg.config).includes(voiceKey));
      const previous = await readFile(file);
      assert.match(await run(), /Existing setup/);
      assert.deepEqual(await readFile(file), previous);
    },
  );
}
test("a missing or unexpected confirmation never writes", async (t) => {
  const { run, empty } = await fixture(t);
  for (const entries of [
    [""],
    ["1", voiceKey, "save"],
    ["1", voiceKey, ""],
    ["1", voiceKey, "SAVE "],
    ["2", "studio", "7777", "", "no"],
  ]) {
    assert.match(await run(entries), /Cancelled/);
    await empty();
  }
});
test("invalid models, addresses, duplicate key and model, and control characters stay out of storage and feedback", async (t) => {
  const { run, empty } = await fixture(t);
  for (const answers of [
    ["6"],
    ["1", ""],
    ["2", "studio", "0"],
    ["2", "studio", "65536"],
    ["2", "studio", "remote.invalid"],
    ["3", "sk-" + voiceKey],
    ["3", voiceKey, voiceKey],
    ["4", "bad id"],
    ["1", "extra line\n" + voiceKey],
    ["5", "studio", "8000", " ", voiceKey],
  ]) {
    await assert.rejects(run(answers), (error) => !problemText(error).includes(voiceKey));
    await empty();
  }
  assert(!problemText(new Error(voiceKey)).includes(voiceKey));
});
test("a private setup created during review wins without replacement or temporary files", async (t) => {
  const { run, save, file, root } = await fixture(t);
  const prior = { ATLAS_ASSISTANT_WORKSPACE: uuid(), ATLAS_AGENT_KEY_EXAMPLE: voiceKey };
  await assert.rejects(
    run(["1", localKey, "SAVE"], () => save(file, prior)),
    /left untouched/,
  );
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), prior);
  assert(!(await readdir(root)).some((path) => path.startsWith(".assistant")));
  await assert.rejects(run(), /another workspace/);
});
test("the workspace identity is rechecked after review and a stale choice cannot bind a new owner", async (t) => {
  const { run, save, pointer, identity, empty } = await fixture(t);
  await assert.rejects(
    run(["1", voiceKey, "SAVE"], () => save(pointer, { ...identity, name: "Different" })),
    /workspace changed/,
  );
  await empty();
});
test("old voice or text permission is never silently reused, including a change during setup", async (t) => {
  const { run, journal, save, empty } = await fixture(t);
  const record = blank();
  record.settings.text = true;
  await assert.rejects(
    run(["1", voiceKey, "SAVE"], () => save(journal, record)),
    /Turn off/,
  );
  record.settings.voice = true;
  record.settings.text = false;
  await save(journal, record);
  await assert.rejects(run(), /Turn off/);
  await empty();
});
test("unreadable, malformed and symlinked provider files cannot turn into a new installation", async (t) => {
  const { run, file, root, save } = await fixture(t);
  const path = join(root, "outside");
  await save(path, { private: localKey });
  await symlink(path, file);
  await assert.rejects(run(), /left untouched/);
  assert.equal(JSON.parse(await readFile(path, "utf8")).private, localKey);
  await rename(file, join(root, "old-link"));
  await writeFile(file, "{" + localKey, { mode: 0o600 });
  await assert.rejects(run(), /left untouched/);
  await chmod(file, 0o644);
  await assert.rejects(run(), /left untouched/);
  assert.equal(await readFile(file, "utf8"), "{" + localKey);
});
test("a public data folder, symlinked journal, invalid identity and malformed journal fail before any key prompt", async (t) => {
  const { run, root, journal, pointer, save, empty } = await fixture(t);
  await chmod(root, 0o755);
  await assert.rejects(run(), /0700/);
  await chmod(root, 0o700);
  await symlink(pointer, journal);
  await assert.rejects(run(), { code: "ELOOP" });
  await rename(journal, journal + ".link");
  await save(journal, { private: voiceKey });
  await assert.rejects(run(), (e) => !problemText(e).includes(voiceKey));
  await save(pointer, { id: uuid() });
  await assert.rejects(run(), /Open Atlas first/);
  await empty();
});
test("input interruption leaves private journal and provider state untouched", async (t) => {
  const { root, save, journal, empty } = await fixture(t);
  const record = blank();
  record.settings.profile = "Local preferences";
  await save(journal, record);
  await assert.rejects(
    setupAssistant(
      root,
      async () => {
        throw Error("cancel");
      },
      () => {},
    ),
    /cancel/,
  );
  assert.deepEqual(JSON.parse(await readFile(journal, "utf8")), record);
  await empty();
});

test("a local text route cannot reuse the voice service key, and port 80 is explicit at review", async (t) => {
  const { run, empty } = await fixture(t);
  await assert.rejects(run(["5", "studio", "8080", voiceKey, voiceKey]), /separate/);
  await empty();
  assert.match(await run(["2", "studio", "80", "", "no"]), /port 80/);
  await empty();
});
