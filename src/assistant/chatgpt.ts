// Device-local ChatGPT catalogue. No access to cookies, messages or private app transports.
import { join, resolve } from "node:path";
import { lstat, realpath } from "node:fs/promises";
import type { DatabaseSync } from "node:sqlite";
import { digest, LocalError } from "../files";
import type { Reference } from "./references";
import type { ChatWatch, Book } from "./contracts";

type Request = Pick<ChatWatch, "project" | "thread" | "title">;
type Match = Pick<ChatWatch, "binding" | "updated"> & { owner: string };
function unavailable() {
  return new LocalError(
    409,
    "Cannot verify this ChatGPT link. Check its exact title, account, project and local desktop library.",
  );
}

export async function inspect(
  home: string,
  workspace: string,
  targets: (Request & { source?: string })[],
  absent?: Set<string>,
) {
  const matches = new Map<string, Match>();
  if (!targets.length) return matches;
  let db: DatabaseSync | undefined;
  try {
    const file = join(home, ".local", "share", "chatgpt-desktop-account", "sqlite", "codex.db");
    const s = await lstat(file);
    if (
      !s.isFile() ||
      s.nlink !== 1 ||
      s.uid !== process.getuid?.() ||
      (s.mode & 0o022) !== 0 ||
      (await realpath(file)) !== resolve(file)
    )
      return matches;
    const { DatabaseSync } = await import("node:sqlite");
    db = new DatabaseSync(file, { readOnly: true, enableDoubleQuotedStringLiterals: false });
    db.exec("PRAGMA query_only=ON;PRAGMA trusted_schema=OFF;PRAGMA busy_timeout=100;");
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='local_thread_catalog' AND type='table'").get())
      return matches;
    const q = db.prepare(
      "SELECT host_id,project_id,display_title,source_updated_at,missing_candidate FROM local_thread_catalog WHERE thread_id=? AND source_kind='chatgpt' LIMIT 2",
    );
    for (const target of targets) {
      const rows = q.all(target.thread);
      if (!rows.length) absent?.add(target.thread);
      if (rows.length !== 1) continue;
      const r = rows[0];
      if (
        typeof r.host_id !== "string" ||
        !/^chatgpt:[a-zA-Z0-9_:-]{1,190}$/.test(r.host_id) ||
        (target.source !== undefined && target.source !== r.project_id) ||
        r.display_title !== target.title ||
        r.missing_candidate !== 0 ||
        !(
          r.project_id === null ||
          (typeof r.project_id === "string" && /^[a-zA-Z0-9_-]{1,120}$/.test(r.project_id))
        ) ||
        typeof r.source_updated_at !== "number"
      )
        continue;
      const updated = Math.round(r.source_updated_at * 1000);
      if (!Number.isSafeInteger(updated) || updated <= 0 || updated > Date.now() + 30000) continue;
      matches.set(target.thread, {
        owner: digest(["atlas-chat-owner", workspace, r.host_id]),
        binding: digest([workspace, target.project, target.thread, target.title, r.host_id, r.project_id]),
        updated,
      });
    }
  } catch {
    matches.clear();
    absent?.clear();
  } finally {
    db?.close();
  }
  return matches;
}
// An existing watch proves which account the owner selected. Never return an
// account identifier, or let a list file choose or replace this binding.
export async function confirmedAccount(home: string, workspace: string, watch: ChatWatch) {
  const match = (await inspect(home, workspace, [watch])).get(watch.thread);
  if (watch.state !== "matched" || !match || match.binding !== watch.binding || match.updated < watch.updated)
    throw unavailable();
  return match.owner;
}
// Both one-off and recurring checks require an exact unique source record.
export async function verifyReferences(
  home: string,
  workspace: string,
  refs: Reference[],
): Promise<ChatWatch[]> {
  const verified = await inspect(home, workspace, refs);
  const checked = Date.now();
  return refs.flatMap(({ thread, source, project, title, updated, retry, seen }) => {
    if (retry) retry.attempted = checked;
    const row = verified.get(thread);
    return row && (!retry || retry.owner === row.owner) && row.updated >= updated
      ? [
          {
            thread,
            source,
            project,
            title,
            binding: row.binding,
            updated: row.updated,
            checked,
            seen: seen ?? updated,
            state: "matched" as const,
          },
        ]
      : [];
  });
}
export function promote(book: Book, matches: ChatWatch[]) {
  if (!matches.length) return;
  const ids = new Set(matches.map((w) => w.thread));
  if (
    ids.size !== matches.length ||
    book.web?.some((w) => ids.has(w.thread)) ||
    (book.web?.length ?? 0) + matches.length > 64
  )
    throw unavailable();
  (book.web ??= []).push(...matches);
  book.references = book.references?.filter((r) => !ids.has(r.thread));
  if (!book.references?.length) {
    delete book.references;
    delete book.settings.shareReferences;
  }
}
export async function connectChat(home: string, workspace: string, target: Request): Promise<ChatWatch> {
  const match = (await inspect(home, workspace, [target])).get(target.thread);
  if (!match) throw unavailable();
  return {
    ...target,
    binding: match.binding,
    updated: match.updated,
    seen: match.updated,
    checked: Date.now(),
    state: "matched",
  };
}
export async function checkChats(home: string, workspace: string, selected: ChatWatch[]) {
  const found = await inspect(home, workspace, selected);
  for (const watch of selected) {
    const match = found.get(watch.thread);
    watch.checked = Date.now();
    if (!match || match.binding !== watch.binding || match.updated < watch.updated) {
      watch.state = "unknown";
      continue;
    }
    watch.updated = match.updated;
    watch.state = "matched";
  }
}
