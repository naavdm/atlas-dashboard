import type { DatabaseSync } from "node:sqlite";
import { checkResponseTotals } from "./api-receipt";
import { type ApiReader, recordingLimit, visibleRecordingLimit } from "../shared/api-recording";
import { usageRow, type UsageRow } from "../shared/usage-row";
import { counted } from "../shared/wording";

const profiles = {
  openai: [0x41544c11, "OpenAI", "openai"],
  anthropic: [0x41544c12, "Anthropic", "claude"],
  gemini: [0x41544c13, "Google Gemini", "gemini"],
  openrouterFile: [0x41544c14, "OpenRouter", "openrouter"],
} as const;

// A recorder file is dedicated to one provider. Check the version and
// schema before using it. Never migrate or take over an unrelated database.
export const recordingDDL = [
  "CREATE TABLE readings (id TEXT PRIMARY KEY, at TEXT NOT NULL, upstream TEXT UNIQUE, body TEXT NOT NULL) STRICT",
  "CREATE INDEX readings_by_time ON readings (at DESC, id)",
];
export const application = (source: ApiReader) => profiles[source][0];

export function verifyRecording(db: DatabaseSync, source: ApiReader) {
  const schema = db
    .prepare("SELECT sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY rowid LIMIT 3")
    .all();
  if (
    db.prepare("PRAGMA application_id").get()?.application_id !== application(source) ||
    db.prepare("PRAGMA user_version").get()?.user_version !== 1 ||
    schema.length !== recordingDDL.length ||
    schema.some((row, i) => row.sql !== recordingDDL[i])
  )
    throw Error();
}

type Stored = { id: unknown; at: unknown; body: unknown; upstream: unknown };
const fields = new Set([
  "id",
  "at",
  "upstream",
  "provider",
  "agent",
  "model",
  "project",
  "session",
  "input",
  "output",
  "cacheRead",
  "cacheWrite",
  "cacheWrite1h",
  "reasoning",
  "total",
  "calls",
  "tools",
  "cost",
  "kind",
]);
export function parseRecorded(source: ApiReader, record: Stored): UsageRow {
  if (typeof record.body !== "string" || record.body.length > 4096) throw Error();
  const row = usageRow.parse(JSON.parse(record.body));
  const [, provider, prefix] = profiles[source];
  if (
    Object.keys(row).some((k) => !fields.has(k)) ||
    row.id !== record.id ||
    row.at !== record.at ||
    (row.upstream ?? null) !== record.upstream ||
    row.provider !== provider ||
    !row.id.startsWith(prefix + ":") ||
    !/^[0-9a-f]{20}$/.test(row.id.slice(prefix.length + 1)) ||
    (row.session && !/^[0-9a-f]{20}$/.test(row.session)) ||
    [row.input, row.output, row.cacheRead, row.cacheWrite, row.cacheWrite1h, row.reasoning].some(
      (n) => n != null && !Number.isSafeInteger(n),
    ) ||
    new Date(row.at).toISOString() !== row.at ||
    row.calls !== 1 ||
    row.tools !== null ||
    (source !== "openrouterFile" && (row.cost !== null || row.upstream !== undefined)) ||
    (row.cost !== null && row.cost > 1e12) ||
    row.kind !== (row.cost === null ? "unknown" : "billed") ||
    (row.cacheWrite1h !== undefined &&
      (source !== "anthropic" || row.cacheWrite === null || row.cacheWrite1h > row.cacheWrite)) ||
    (source !== "anthropic" && source !== "openai" && row.cacheWrite !== null)
  )
    throw Error();
  checkResponseTotals(source, row);
  const { input, output, cacheRead, cacheWrite, total, reasoning } = row;
  if (
    source === "anthropic" &&
    (input === null ||
      output === null ||
      reasoning !== null ||
      input + output + (cacheRead ?? 0) + (cacheWrite ?? 0) !== total)
  )
    throw Error();
  if (
    source === "openrouterFile" &&
    (input === null ||
      output === null ||
      (cacheRead ?? 0) > input ||
      (reasoning ?? 0) > output ||
      input + output !== total)
  )
    throw Error();
  return row;
}

export function readRecording(db: DatabaseSync, source: ApiReader) {
  verifyRecording(db, source);
  const n = Number(db.prepare("SELECT COUNT(*) AS n FROM readings").get()?.n);
  if (!Number.isSafeInteger(n) || n < 0 || n > recordingLimit) throw Error();
  const usage: UsageRow[] = [];
  // Cap the result independently of the size of the original application log.
  const select = db.prepare(
    "SELECT id, at, upstream, CASE WHEN length(CAST(body AS BLOB)) <= 4096 THEN body END AS body FROM readings ORDER BY at DESC, id LIMIT ?",
  );
  for (const item of select.iterate(visibleRecordingLimit)) usage.push(parseRecorded(source, item as Stored));
  const warnings: string[] = [];
  if (n > usage.length)
    warnings.push(
      "Showing the newest " +
        usage.length.toLocaleString() +
        " of " +
        counted(n, "response") +
        ". Older records stay in your recorder file. Totals cover the visible records.",
    );
  if (n >= recordingLimit)
    warnings.push(
      "Recorder full. Stop your writer and move this file to a private archive before recording more.",
    );
  if (source === "openrouterFile")
    warnings.push("Only non-BYOK credit charges are included. Upstream fees are separate.");
  return {
    usage,
    summary: counted(usage.length, "recorded API response") + " · local recorder",
    warnings,
    ...(n > usage.length && { countersPartial: true }),
  };
}
