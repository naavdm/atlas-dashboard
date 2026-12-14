// Standalone Claude Code status line. Keep raw session input in memory only.
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { mkdir, lstat, writeFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
const quiet = process.argv[2] === "--quiet";

async function capture() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 1024 * 1024) throw Error();
    chunks.push(chunk);
  }
  const limits = JSON.parse(Buffer.concat(chunks).toString("utf8"))?.rate_limits;
  const at = Date.now();
  const windows = [];
  for (const [key, minutes] of [["seven_day", 10080], ["five_hour", 300]]) {
    const raw = limits?.[key];
    const used = raw?.used_percentage;
    const seconds = raw?.resets_at;
    if (!Number.isFinite(used) || used < 0 || used > 100 || !Number.isSafeInteger(seconds)
      || seconds * 1000 <= at || seconds > 8_640_000_000_000) continue;
    windows.push({ minutes, used, reset: seconds * 1000 });
  }
  // An early session update can lack both windows. Keep the last timestamp intact.
  if (!windows.length) {
    if (!quiet) console.log("Claude Code · Waiting for usage");
    return;
  }
  const dir = join(homedir(), ".atlas-local");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await lstat(dir);
  if (!stat.isDirectory() || (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700))) throw Error();
  const tmp = join(dir, ".claude-" + randomUUID());
  try {
    await writeFile(tmp, JSON.stringify({ at, windows }), { flag: "wx", mode: 0o600 });
    await rename(tmp, join(dir, "claude-quota.json"));
  } finally { await unlink(tmp).catch(() => {}); }
  if (!quiet) console.log(windows.map(w =>
    (w.minutes === 300 ? "5h" : "Week") + " " + +(100 - w.used).toFixed(1) + "% left").join(" · "));
}

if (process.argv[2] === "--setup") {
  const command = [process.execPath, fileURLToPath(import.meta.url)].map(quote).join(" ");
  console.log(JSON.stringify({ statusLine: { type: "command", command } }, null, 2));
} else {
  capture().catch(() => {
    if (!quiet) console.log("Atlas · Check quota setup");
    process.exitCode = 1;
  });
}
