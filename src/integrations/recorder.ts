// Standalone opt-in Node helper. It never imports an AI SDK, calls a
// provider, reads environment secrets or accepts a path from the caller.
import { closeSync, lstatSync, mkdirSync, openSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { DatabaseSync } from "node:sqlite";
import { isApiReader, recordingFile, recordingLimit, type ApiReader } from "../shared/api-recording";
import { observedBreakdown } from "../shared/reading-copies";
import type { UsageRow } from "../shared/connections";
import { responseReading } from "./api-receipt";
import { application, parseRecorded, recordingDDL, verifyRecording } from "./recorded-api";

type Result = "saved" | "duplicate" | "updated" | "conflict" | "full" | "busy" | "invalid" | "unavailable";

function checkPrivate(file: string, directory: boolean, parent = false) {
  const stat = lstatSync(file);
  if (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) throw Error();
  if (process.getuid && (stat.uid !== process.getuid() || stat.mode & (parent ? 0o022 : 0o077)))
    throw Error();
  return stat;
}

function prepare(source: ApiReader) {
  const home = homedir();
  if (!home) throw Error();
  const base = join(home, ".atlas-usage"),
    dir = join(base, "recordings");
  for (const path of [base, dir]) {
    try {
      mkdirSync(path, { mode: 0o700 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    checkPrivate(path, true, path === base);
  }
  const file = join(dir, recordingFile(source));
  // Never create a database on top of stray recovery files. An active
  // recorder may have a journal, but it will already have a primary file.
  let companion = false;
  // Only accept private, ordinary files in our fixed per-user folder.
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    try {
      checkPrivate(file + suffix, false);
      companion = true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }
  let created = false;
  if (!companion) {
    try {
      closeSync(openSync(file, "wx", 0o600));
      created = true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
  const stat = checkPrivate(file, false);
  if (!stat.size && !created) {
    // Another writer may be initializing the store. Never claim an
    // existing blank file, including after an interrupted first write.
    if (Date.now() - stat.mtimeMs < 2000) throw Object.assign(Error(), { code: "EBUSY" });
    throw Error();
  }
  if (stat.size) {
    const fd = openSync(file, "r");
    try {
      const header = Buffer.alloc(100);
      if (
        readSync(fd, header, 0, header.length, 0) !== header.length ||
        header.toString("utf8", 0, 16) !== "SQLite format 3\0" ||
        header.readUInt32BE(68) !== application(source)
      )
        throw Error();
    } finally {
      closeSync(fd);
    }
  }
  return { file, blank: created && stat.size === 0 };
}

function store(db: DatabaseSync, source: ApiReader, row: UsageRow, live: boolean, blank: boolean): Result {
  db.exec(
    "PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA busy_timeout=350; PRAGMA synchronous=FULL; BEGIN IMMEDIATE;",
  );
  if (blank && !db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get()) {
    db.exec("PRAGMA application_id=" + application(source) + "; PRAGMA user_version=1;");
    for (const sql of recordingDDL) db.exec(sql);
  }
  verifyRecording(db, source);
  const old = db.prepare("SELECT id, at, upstream, body FROM readings WHERE id=?").get(row.id);
  if (old) {
    const previous = parseRecorded(source, {
      id: old.id,
      at: old.at,
      upstream: old.upstream,
      body: old.body,
    });
    if (live) row.at = previous.at;
    const detail = observedBreakdown(previous, row);
    if (!detail || !isDeepStrictEqual({ ...previous, ...detail }, { ...row, ...detail })) return "conflict";
    Object.assign(row, detail);
    if (isDeepStrictEqual(previous, row)) return "duplicate";
  } else {
    if (row.upstream && db.prepare("SELECT 1 FROM readings WHERE upstream=?").get(row.upstream))
      return "conflict";
    if (Number(db.prepare("SELECT COUNT(*) AS n FROM readings").get()?.n) >= recordingLimit) return "full";
  }
  const body = JSON.stringify(row);
  if (Buffer.byteLength(body) > 4096) return "invalid";
  db.prepare(
    "INSERT INTO readings(id, at, upstream, body) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
  ).run(row.id, row.at, row.upstream ?? null, body);
  db.exec("COMMIT");
  return old ? "updated" : "saved";
}

// Use the final provider response after a successful request. An explicit
// observation timestamp is required for historical, undated inputs.
export async function recordUsage(
  provider: string,
  response: unknown,
  labels: unknown = {},
): Promise<Result> {
  const source = provider === "openrouter" ? "openrouterFile" : provider;
  if (!isApiReader(source)) return "invalid";
  let row: UsageRow;
  let live = false;
  try {
    row = responseReading(source, response, labels, () => {
      live = true;
      return new Date().toISOString();
    });
  } catch {
    return "invalid";
  }
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const { file, blank } = prepare(source);
    const db = new DatabaseSync(file, { allowExtension: false });
    try {
      return store(db, source, row, live, blank);
    } finally {
      // Closing automatically rolls back any uncommitted attempt.
      db.close();
    }
  } catch (e) {
    const error = e as { errcode?: number; code?: string };
    const primary = (error?.errcode ?? 0) & 255;
    if (primary === 5 || primary === 6 || error?.code === "EBUSY") return "busy";
    return primary === 13 ? "full" : "unavailable";
  }
}
