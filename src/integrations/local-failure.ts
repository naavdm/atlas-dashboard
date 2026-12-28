import { isApiReader } from "../shared/api-recording";
import type { Config } from "../shared/connections";

// Worker errors can contain private paths, SQL values and source text. Only
// non-sensitive, predefined issue codes may cross the worker boundary.
type Issue = "access" | "changed" | "format" | "missing" | "unsupportedPath" | "other";

export class LocalReadIssue extends Error {
  constructor(readonly issue: Issue) {
    super("Could not read the selected local data.");
  }
}

export function localIssue(error: unknown): Issue {
  if (error instanceof LocalReadIssue) return error.issue;
  if (!error || typeof error !== "object") return "other";
  const { code, errcode } = error as NodeJS.ErrnoException & { errcode?: number };
  if (code === "EACCES" || code === "EPERM") return "access";
  if (code === "ENOENT") return "missing";
  if (code === "ELOOP" || code === "ENOTDIR") return "unsupportedPath";
  if (code === "EBUSY" || code === "ETXTBSY") return "changed";
  if (error instanceof SyntaxError) return "format";
  if (code === "ERR_SQLITE_ERROR" && typeof errcode === "number") {
    // Primary SQLite result codes: https://www.sqlite.org/rescode.html
    const primary = errcode & 255;
    if ([3, 8, 14, 23].includes(primary)) return "access";
    if ([5, 6].includes(primary)) return "changed";
    if ([1, 11, 17, 26].includes(primary)) return "format";
  }
  return "other";
}

export function localRecovery(config: Config, issue: unknown): string | undefined {
  if (config.target === "recorder" && isApiReader(config.source)) {
    if (issue === "missing") return "Waiting for a first recording. Call recordUsage in the app on this computer, then refresh.";
    if (issue === "changed") return "The recording changed during this read. Refresh again in a moment.";
    if (issue === "access" || issue === "unsupportedPath")
      return "Check access to your private .atlas-usage/recordings folder. Use a regular local file.";
    return "Couldn’t read this recording. Check the provider and recorder version. Keep a backup before moving the file.";
  }
  const name = config.source === "codex" ? config.target === "desktop" ? "Codex desktop" : "Codex CLI"
    : config.source === "claude" ? "Claude Code"
    : config.source === "hermes" ? "Hermes"
    : config.source === "openclaw" ? "OpenClaw" : "";
  if (!name) return;
  switch (issue) {
    case "access":
      return "Couldn’t open " + name + " data. Run Atlas under the same OS user, check read permissions and retry.";
    case "changed":
      return "No stable, readable " + name + " snapshot. Wait for writes to finish and retry. Leave database files intact.";
    case "unsupportedPath":
      return "Unsupported " + name + " location. Use regular files in the standard local folder. Linked or external files can be skipped.";
    case "format":
      return "Unsupported or incomplete " + name + " data. Check the installed version and retry after startup. Do not edit the database.";
    case "missing":
      switch (config.source) {
        case "codex":
          return "No readable " + name + " session database found. Check the selected location for a state_*.sqlite file. Use the other location only if it holds your sessions.";
        case "claude":
          return "No local Claude Code projects folder found. Check the OS user and the standard .claude/projects location. Custom data folders are unsupported.";
        case "hermes":
          return "No readable Hermes data found. Check the profile name, local access and whether Hermes has recorded any sessions or jobs.";
        case "openclaw":
          return "No OpenClaw job database found. The reader needs .openclaw/state/openclaw.sqlite. Older JSON stores are unsupported.";
      }
  }
}
