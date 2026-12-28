import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

type Settings = "new" | "merge" | "installed" | "custom" | "unknown";
export type ClaudeSetup = {
  status: Settings;
  command: string;
  windows: boolean;
  preparedAt: number;
};

// The browser launcher runs Node itself. The installed app runs Electron,
// which cannot be used as the Node executable in Claude Code's shell.
export function helperCommand(file: string, node: string | null, windows: boolean) {
  function quote(text: string) {
    if (!text || /[\x00-\x1f\x7f]/.test(text)) throw Error("Unsupported path");
    if (!windows) return "'" + text.replaceAll("'", "'\\''") + "'";
    // A single literal argument must work in both Git Bash and PowerShell.
    const path = text.replaceAll("\\", "/");
    if (!path.includes("'")) return "'" + path + "'";
    if (/["$`!]/.test(path)) throw Error("Unsupported path");
    return '"' + path + '"';
  }
  return (node && !windows ? quote(node) : "node") + " " + quote(file);
}

const max = 256 * 1024;
async function inspect(home: string, command: string): Promise<Settings> {
  const folder = join(home, ".claude");
  const file = join(folder, "settings.json");
  try {
    if (!(await lstat(folder)).isDirectory()) return "unknown";
    const meta = await lstat(file);
    if (!meta.isFile() || meta.size > max) return "unknown";
    const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const current = await fd.stat();
      if (!current.isFile() || current.size > max || meta.ino !== current.ino ||
          meta.dev !== current.dev || (process.getuid && current.uid !== process.getuid())) return "unknown";
      const buf = Buffer.alloc(max + 1);
      const { bytesRead } = await fd.read(buf);
      if (bytesRead !== current.size) return "unknown";
      const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buf.subarray(0, bytesRead)));
      if (!data || typeof data !== "object" || Array.isArray(data)) return "unknown";
      if (!Object.hasOwn(data, "statusLine")) return Object.keys(data).length ? "merge" : "new";
      const line = data.statusLine;
      return line?.type === "command" && (line.command === command || line.command === command + " --context")
        ? "installed" : "custom";
    } finally {
      await fd.close();
    }
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "new" : "unknown";
  }
}

// Never echo the user's settings or existing command, even in an error.
export async function claudeSetup(home: string, helper: string, desktop: boolean): Promise<ClaudeSetup> {
  if (!isAbsolute(home) || !(await lstat(helper)).isFile()) throw Error("Missing helper");
  const windows = process.platform === "win32";
  const command = helperCommand(helper, desktop ? null : process.execPath, windows);
  const status = process.env.CLAUDE_CONFIG_DIR || process.env.ATLAS_CLAUDE_CUSTOM === "1"
    ? "unknown" : await inspect(home, command);
  return { status, command, windows, preparedAt: Date.now() };
}
