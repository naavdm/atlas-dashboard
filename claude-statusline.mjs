// Standalone Claude Code status line. Keep raw session input in memory only.
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { mkdir, lstat, writeFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
const quiet = process.argv.includes("--quiet");
const withContext = process.argv.includes("--context");

async function capture() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 1024 * 1024) throw Error();
    chunks.push(chunk);
  }
  const source = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const limits = source?.rate_limits;
  const rawContext = withContext ? source?.context_window : null;
  const capacity = rawContext?.context_window_size,
    used = rawContext?.used_percentage;
  const context =
    Number.isSafeInteger(capacity) && capacity > 0 && Number.isFinite(used) && used >= 0 && used <= 100;
  const at = Date.now();
  const windows = [];
  for (const [key, minutes] of [
    ["seven_day", 10080],
    ["five_hour", 300],
  ]) {
    const raw = limits?.[key];
    const used = raw?.used_percentage;
    const seconds = raw?.resets_at;
    if (
      !Number.isFinite(used) ||
      used < 0 ||
      used > 100 ||
      !Number.isSafeInteger(seconds) ||
      seconds * 1000 <= at ||
      seconds > 8_640_000_000_000
    )
      continue;
    windows.push({ minutes, used, reset: seconds * 1000 });
  }
  // An early session update can lack both windows. Keep the last timestamp intact.
  if (!windows.length && !context) {
    if (!quiet) console.log("Claude Code · Waiting for usage");
    return;
  }
  const dir = join(homedir(), ".atlas-local");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await lstat(dir);
  if (
    !stat.isDirectory() ||
    (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700))
  )
    throw Error();
  async function save(name, value) {
    const tmp = join(dir, ".claude-" + randomUUID());
    try {
      await writeFile(tmp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
      await rename(tmp, join(dir, name));
    } finally {
      await unlink(tmp).catch(() => {});
    }
  }
  if (windows.length) await save("claude-quota.json", { at, windows });
  if (context) await save("claude-context.json", { at, capacity, used });
  if (!windows.length) {
    if (!quiet) console.log("Claude Code · " + used + "% context");
    return;
  }
  if (!quiet)
    console.log(
      windows
        .map((w) => {
          const left = 100 - w.used;
          const rounded = +left.toFixed(1);
          const display = !rounded && left > 0 ? "<0.1" : rounded === 100 && w.used > 0 ? ">99.9" : rounded;
          return (w.minutes === 300 ? "5h" : "Week") + " " + display + "% left";
        })
        .join(" · "),
    );
}

if (process.argv[2] === "--setup") {
  const command =
    [process.execPath, fileURLToPath(import.meta.url)].map(quote).join(" ") +
    (withContext ? " --context" : "");
  console.log(JSON.stringify({ statusLine: { type: "command", command } }, null, 2));
} else {
  capture().catch(() => {
    if (!quiet) console.log("Atlas · Check quota setup");
    process.exitCode = 1;
  });
}
