import { constants } from "node:fs";
import { link, lstat, open, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { syncDirectory } from "../files";
import { identitySchema } from "../shared/recovery";
import { credentialText } from "../shared/credential-text";
import { book } from "./contracts";
import { loadProviderSetup, providerConfig } from "./providers";

// Interactive, host-only installation. No network, ambient provider keys,
// browser endpoint or permission changes. The launcher owns the data lock.
type Prompt = (question: string) => Promise<string>;
type Print = (text: string) => void;

class Problem extends Error {}
export const problemText = (error: unknown) =>
  error instanceof Problem
    ? error.message
    : "Could not verify local setup. Check the private folder and Connection check before retrying.";

async function readPrivate(path: string, max: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const s = await file.stat();
    if (!s.isFile() || s.uid !== process.getuid!() || s.size > max || s.mode & 0o077) throw Error();
    return JSON.parse(await file.readFile("utf8"));
  } finally {
    await file.close();
  }
}

export async function setupWorkspace(root: string) {
  const dir = await lstat(root);
  if (!dir.isDirectory() || !process.getuid || dir.uid !== process.getuid() || (dir.mode & 0o777) !== 0o700)
    throw new Problem("Use your private Atlas data folder with permissions 0700.");
  try {
    const w = identitySchema.parse(await readPrivate(join(root, "workspace.json"), 65536));
    const folder = await lstat(join(root, w.id));
    if (!folder.isDirectory() || folder.uid !== dir.uid || (folder.mode & 0o077) !== 0) throw Error();
    return w;
  } catch {
    throw new Problem("Open Atlas first. Create or select your workspace, then stop the launcher.");
  }
}

async function checkReady(root: string, id: string) {
  try {
    const record = book.parse(await readPrivate(join(root, id, "assistant.json"), 24 * 1024 * 1024));
    if (record.settings.voice || record.settings.text) {
      throw new Problem(
        "Turn off voice and the text model in Voice & privacy before connecting a new provider.",
      );
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

// Publish only a complete synced file. link() refuses an existing target,
// including a symlink or a file created after review.
async function install(root: string, values: Record<string, string>) {
  const to = join(root, "assistant-providers.json");
  const tmp = join(root, ".assistant-setup-" + randomUUID());
  const file = await open(tmp, "wx", 0o600);
  try {
    try {
      await file.writeFile(JSON.stringify(values, null, 2) + "\n");
      await file.sync();
    } finally {
      await file.close();
    }
    try {
      await link(tmp, to);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST")
        throw new Problem("A setup file appeared during review. It was left untouched.");
      throw error;
    }
  } finally {
    await unlink(tmp);
    await syncDirectory(root);
  }
}

function reviewExisting(id: string, loaded: Awaited<ReturnType<typeof loadProviderSetup>>, print: Print) {
  const { config: c } = providerConfig(id, false, loaded.values, false, loaded.issue, false);
  const review = c.setup!;
  if (review.file !== "matched") {
    throw new Problem(
      review.file === "unlinked"
        ? "The existing setup belongs to another workspace or has no matching ID. It was left untouched."
        : "Cannot read the existing setup safely. Check file permissions and format. It was left untouched.",
    );
  }
  print("Existing setup · read only");
  print(
    "Voice " +
      (c.voice ? "configured" : "off") +
      " · Text " +
      (c.text ? "configured" : "off") +
      " · Agent routes " +
      Object.keys(c.agents).length,
  );
  if (review.agentsProblem || review.textProblem || review.voiceProblem || c.codexInvalid || c.queueWarning)
    throw new Problem("Some settings need review. See Connection check. Existing setup left untouched.");
  print("No changes. Check permissions in Voice & privacy. This does not test your account.");
}

export async function setupAssistant(root: string, ask: Prompt, print: Print) {
  const workspace = await setupWorkspace(root);
  const loaded = await loadProviderSetup(root, false);
  if (loaded.issue !== "absent") return reviewExisting(workspace.id, loaded, print);
  await checkReady(root, workspace.id);
  const label = credentialText(workspace.name)
    ? "Private workspace"
    : workspace.name.replace(/[\p{Cf}\p{Cc}\p{Zl}\p{Zp}]/gu, " ");
  print("Atlas assistant · " + label + " · " + workspace.id.slice(0, 8));
  print("Private setup only. Nothing connects now. Typed input is hidden. Press Ctrl+C to cancel.");
  print(
    "1   OpenAI live voice\n2   Text on this computer\n3   OpenAI text\n4   OpenAI voice and text with one key\n5   OpenAI voice and local text",
  );
  const choice = await ask("Select 1–5 or press Enter to cancel");
  if (!choice) return print("Cancelled. Nothing saved.");
  if (!/^[1-5]$/.test(choice)) throw new Problem("Choose one number from 1 to 5. Nothing saved.");
  const voice = ["1", "4", "5"].includes(choice),
    local = ["2", "5"].includes(choice),
    text = choice !== "1";
  const values: Record<string, string> = { ATLAS_ASSISTANT_WORKSPACE: workspace.id };
  const key = async (prompt: string, optional = false) => {
    const value = await ask(prompt);
    if (!value && optional) return "";
    if (!/^[!-~]{1,2048}$/.test(value)) throw new Problem("Use a single key with no spaces. Nothing saved.");
    return value;
  };
  if (text) {
    const model = await ask("Exact text model ID");
    if (!/^[\w./:-]{1,96}$/.test(model) || credentialText(model) || /^sk-/i.test(model))
      throw new Problem("Check the text model ID. Never use a key as the model name. Nothing saved.");
    values.ATLAS_ASSISTANT_MODEL = model;
    let host = "https://api.openai.com";
    if (local) {
      const port = await ask("Local Chat Completions port");
      if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
        throw new Problem("Choose a local port from 1 to 65535. Nothing saved.");
      host = "http://127.0.0.1:" + port;
      const secret = await key("Local server key or Enter for none", true);
      if (secret) values.ATLAS_ASSISTANT_CHAT_KEY = secret;
    }
    values.ATLAS_ASSISTANT_CHAT_URL = host + "/v1/chat/completions";
  }
  if (voice || !local) {
    const secret = await key("OpenAI API key");
    if (voice) values.WORKSPACE_ATLAS_REALTIME_API_KEY = secret;
    if (text && !local) values.ATLAS_ASSISTANT_CHAT_KEY = secret;
  }
  if (
    text &&
    [values.WORKSPACE_ATLAS_REALTIME_API_KEY, values.ATLAS_ASSISTANT_CHAT_KEY].includes(
      values.ATLAS_ASSISTANT_MODEL,
    )
  )
    throw new Problem("Use a model ID distinct from the key. Nothing saved.");
  if (voice && local && values.ATLAS_ASSISTANT_CHAT_KEY === values.WORKSPACE_ATLAS_REALTIME_API_KEY)
    throw new Problem("Keep the OpenAI key separate from local server credentials. Nothing saved.");
  const checked = providerConfig(workspace.id, false, values, false, undefined, false).config;
  if (checked.voice !== voice || !!checked.text !== text)
    throw new Problem("Check provider details. Nothing saved.");
  if (voice) print("Voice · GPT-Live-1.1 with Stone · OpenAI");
  if (text)
    print(
      local
        ? "Text · local server on port " + (new URL(values.ATLAS_ASSISTANT_CHAT_URL).port || "80")
        : "Text · OpenAI",
    );
  if (voice || !local) print("OpenAI API usage may be billed when you enable and use it.");
  print(
    "Save in ~/.atlas-local/assistant-providers.json on this computer. Keys are stored as plain text with owner-only access. Your permissions stay unchanged.",
  );
  if ((await ask("Type SAVE to create the file")) !== "SAVE") return print("Cancelled. Nothing saved.");
  const active = await setupWorkspace(root);
  if (active.id !== workspace.id || active.name !== workspace.name)
    throw new Problem("The active workspace changed. Nothing saved.");
  await checkReady(root, workspace.id);
  await install(root, values);
  const saved = await loadProviderSetup(root, false);
  if (
    saved.issue ||
    Object.entries(values).some(([k, v]) => saved.values[k] !== v) ||
    Object.keys(saved.values).length !== Object.keys(values).length
  )
    throw Error();
  print(
    "Saved and checked locally. Start ./atlas and open Voice & privacy. Review daily limits and sharing before enabling a model. No microphone or model was used.",
  );
}
