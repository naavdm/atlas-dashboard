import { constants } from "node:fs";
import { open, lstat, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { Queue } from "../files";
import { safe } from "./context";
import { codexLink as link, type CodexLink as Link, type CodexUpdate } from "./contracts";

// Match an explicitly linked desktop thread, never a project inferred from its folder.
// No prompt, thread list, execution, or private app transport is needed to read a saved answer.
export function codexLinks(value?: string) {
  if (value) {
    try {
      const links = z.array(link).min(1).max(64).parse(JSON.parse(value));
      if (
        new Set(links.map((l) => l.thread)).size === links.length &&
        links.every((l) => links.filter((o) => o.project === l.project).length <= 12)
      )
        return { links, invalid: false };
    } catch {
      /* Do not include private configuration in validation errors. */
    }
    return { links: [], invalid: true };
  }
  return { links: [], invalid: false };
}

const tailBytes = 256 * 1024;
const validId = /^[a-zA-Z0-9_-]{1,128}$/;
const eventTypes = new Map([
  ["CommandExecution", "Command"],
  ["McpToolCall", "Tool"],
  ["FileChange", "File change"],
  ["WebSearch", "Web search"],
  ["DynamicToolCall", "Tool"],
]);
const privateText =
  /(?:<\/?(?:analysis|reasoning|thinking|think|scratchpad)\b|\b(?:api[ _-]?key|password|access[ _-]?token|authorization|client[ _-]?secret|secret|bearer)\s*[:=]?\s+\S+|\b(?:api[ _-]?key|password|secret|token)\s*[:=]\s*\S+|-----BEGIN [^-]+KEY-----)/i;

type Evidence = Omit<CodexUpdate, "thread" | "title" | "checked">;
function parseTail(thread: string, data: string): Evidence {
  const unknown: Evidence = { state: "unconfirmed", tools: [] };
  const rows = data.split("\n");
  const tools: string[] = [];
  let turn = "",
    result = "",
    at = 0,
    matched = false;
  for (let i = rows.length - 1; i >= 0; i--) {
    const line = rows[i];
    if (!line.trim()) continue;
    const event = JSON.parse(line);
    if (event?.type === "token_usage_record") continue;
    const p = event?.payload;
    if (!p) return unknown;
    if (event.type === "event_msg" && p.type === "token_count") continue;
    if (!turn) {
      // A newer incomplete turn, partial write or unknown format must never expose an old answer as current.
      if (
        event.type !== "event_msg" ||
        p.type !== "task_complete" ||
        typeof p.turn_id !== "string" ||
        !validId.test(p.turn_id) ||
        typeof p.last_agent_message !== "string" ||
        !Number.isSafeInteger(p.completed_at) ||
        p.completed_at <= 0 ||
        p.completed_at * 1000 > Date.now() + 300000
      )
        return unknown;
      turn = p.turn_id;
      result = p.last_agent_message;
      at = p.completed_at * 1000;
      continue;
    }
    if (event.type !== "event_msg") continue;
    if (
      p.type === "task_complete" ||
      p.type === "task_started" ||
      p.type === "turn_aborted" ||
      p.type === "user_message"
    )
      break;
    if (p.type !== "item_completed") continue;
    if (p.turn_id !== turn) break;
    if (p.thread_id !== thread) return unknown;
    const item = p.item;
    if (item?.type === "AgentMessage" && ["final", "final_answer"].includes(item.phase)) {
      if (
        matched ||
        !Array.isArray(item.content) ||
        item.content.length !== 1 ||
        item.content[0]?.type !== "Text" ||
        item.content[0]?.text !== result ||
        !result.trim()
      )
        return unknown;
      matched = true;
    }
    const label = eventTypes.get(item?.type);
    if (label && tools.length < 8) {
      const name =
        item.type === "McpToolCall" &&
        typeof item.tool === "string" &&
        /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(item.tool) &&
        safe(item.tool) === item.tool
          ? item.tool
          : label;
      const status = ["completed", "failed", "cancelled", "declined"].includes(item.status)
        ? item.status
        : "recorded";
      tools.push(name + " · " + status);
    }
  }
  if (!matched) return unknown;
  return saved(turn, at, result, tools.reverse());
}
function saved(turn: string, at: number, result: string, tools: string[]): Evidence {
  if (safe(result) !== result || privateText.test(result)) return { state: "withheld", at, turn, tools: [] };
  return {
    state: "saved",
    at,
    turn,
    output: result.slice(0, 8000),
    truncated: result.length > 8000,
    tools,
  };
}

async function fileIdentity(path: string) {
  const s = await lstat(path, { bigint: true });
  if (
    !s.isFile() ||
    s.nlink !== 1n ||
    !process.getuid ||
    s.uid !== BigInt(process.getuid()) ||
    (s.mode & 0o002n) !== 0n ||
    s.size > BigInt(Number.MAX_SAFE_INTEGER)
  )
    throw Error();
  return { key: [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":"), size: Number(s.size) };
}
async function companion(path: string) {
  try {
    return (await fileIdentity(path)).key;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw e;
  }
}
async function lookup(dir: string, links: Link[]) {
  if (!isAbsolute(dir) || (await realpath(dir)) !== dir) throw Error();
  const names = (await readdir(dir)).filter((n) => /^state_\d+\.sqlite$/.test(n));
  if (names.length !== 1) throw Error();
  const file = join(dir, names[0]);
  return database(file, (db) => {
    const paths = new Map<string, string>();
    if (
      !db
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE name='threads' AND type='table' AND sql LIKE 'CREATE TABLE %'",
        )
        .get()
    )
      throw Error();
    const st = db.prepare(
      "SELECT rollout_path FROM threads WHERE id=? AND name=? AND cwd=? AND archived=0 LIMIT 2",
    );
    for (const l of links) {
      const rows = st.all(l.thread, l.title, l.cwd);
      const path = rows[0]?.rollout_path;
      if (rows.length === 1 && typeof path === "string" && path.length <= 4096) paths.set(l.thread, path);
    }
    return paths;
  });
}

function registeredPath(dir: string, path: string | undefined, thread: string): path is string {
  if (!path || !isAbsolute(path)) return false;
  const name = relative(dir, path).split(sep).join("/");
  return (
    /^sessions\/\d{4}\/\d{2}\/\d{2}\/rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-[a-f0-9-]{36}\.jsonl$/.test(name) &&
    name.endsWith("-" + thread + ".jsonl") && join(dir, name) === path
  );
}

// Setup checks only the selected index rows. It never opens a conversation.
export async function confirmLocalThreads(home: string, links: Link[]) {
  const dir = desktopHome(home);
  const paths = await lookup(dir, links);
  return new Set(links.filter((l) => registeredPath(dir, paths.get(l.thread), l.thread)).map((l) => l.thread));
}

type Reader = import("node:sqlite").DatabaseSync;
async function database<T>(file: string, read: (db: Reader) => T) {
  if ((await realpath(file)) !== file) throw Error();
  const before = await fileIdentity(file);
  const related = () => Promise.all(["-wal", "-shm", "-journal"].map((ext) => companion(file + ext)));
  const [wal, shm, journal] = await related();
  if (!!wal !== !!shm || journal) throw Error();
  const { DatabaseSync } = await import("node:sqlite");
  // A dormant DB must stay dormant, including its -wal and -shm companions.
  const db = new DatabaseSync(wal ? file : pathToFileURL(file).href + "?immutable=1", {
    readOnly: true,
    allowExtension: false,
  });
  let value: T;
  try {
    db.exec(
      "PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=0; PRAGMA temp_store=MEMORY; BEGIN;",
    );
    value = read(db);
  } finally {
    db.close();
  }
  if (!wal && ((await fileIdentity(file)).key !== before.key || (await related()).some(Boolean)))
    throw Error();
  return value;
}

// The desktop can compact the rollout to a single enormous compressed frame.
// Its own turn index gives a bounded, attributable read without inflating the archive.
async function history<T>(dir: string, read: (db: Reader) => T) {
  const names = (await readdir(dir)).filter((n) => /^thread_history_\d+\.sqlite$/.test(n));
  if (names.length !== 1) throw Error();
  return database(join(dir, names[0]), (db) => {
    if (
      db
        .prepare(
          "SELECT name FROM sqlite_schema WHERE name IN ('thread_turns','thread_items') AND type='table' AND sql LIKE 'CREATE TABLE %'",
        )
        .all().length !== 2
    )
      throw Error();
    return read(db);
  });
}
const turnSchema = z.object({
  turn_id: z.string().regex(validId),
  status: z.string(),
  first_user_item_id: z.string().nullable(),
  final_agent_item_id: z.string().nullable(),
  completed_at: z.number().int().nullable(),
  rollout_ordinal: z.number().int().nonnegative(),
});
type IndexTurn = z.infer<typeof turnSchema>;
const turnFields = "turn_id,status,first_user_item_id,final_agent_item_id,completed_at,rollout_ordinal";
function turns(db: Reader, thread: string, limit: number) {
  return db
    .prepare(
      "SELECT " + turnFields + " FROM thread_turns WHERE thread_id=? ORDER BY rollout_ordinal DESC LIMIT ?",
    )
    .all(thread, limit)
    .map((t) => turnSchema.parse(t));
}
function item(db: Reader, thread: string, turn: string, id: string, kind: string) {
  const row = db
    .prepare(
      "SELECT item_json FROM thread_items WHERE thread_id=? AND turn_id=? AND item_id=? AND item_type=? AND length(CAST(item_json AS BLOB)) <= 131072 LIMIT 2",
    )
    .all(thread, turn, id, kind);
  if (row.length !== 1 || typeof row[0].item_json !== "string") throw Error();
  const value = JSON.parse(row[0].item_json);
  if (value?.type !== kind || value.id !== id) throw Error();
  return value;
}
const indexedTools: Record<string, string> = {
  commandExecution: "Command",
  fileChange: "File change",
  webSearch: "Web search",
  dynamicToolCall: "Tool",
  mcpToolCall: "Tool",
};
function activities(db: Reader, thread: string, turn: string) {
  const rows = db
    .prepare(
      "SELECT item_type,rollout_ordinal FROM thread_items WHERE thread_id=? AND turn_id=? ORDER BY rollout_ordinal DESC LIMIT 96",
    )
    .all(thread, turn);
  return rows
    .filter((r) => typeof r.item_type === "string" && Object.hasOwn(indexedTools, r.item_type))
    .slice(0, 8)
    .reverse()
    .map((r) => ({ name: indexedTools[String(r.item_type)], ordinal: Number(r.rollout_ordinal) }));
}
function finalReply(db: Reader, thread: string, t?: IndexTurn): Evidence {
  const unknown: Evidence = { state: "unconfirmed", tools: [] };
  if (
    !t ||
    t.status !== "completed" ||
    !t.completed_at ||
    !t.final_agent_item_id ||
    t.completed_at < 1 ||
    t.completed_at * 1000 > Date.now() + 300000
  )
    return unknown;
  const message = item(db, thread, t.turn_id, t.final_agent_item_id, "agentMessage");
  if (
    !["final", "final_answer"].includes(message.phase) ||
    typeof message.text !== "string" ||
    !message.text.trim()
  )
    return unknown;
  return saved(
    t.turn_id,
    t.completed_at * 1000,
    message.text,
    activities(db, thread, t.turn_id).map((a) => a.name + " · recorded"),
  );
}
export function desktopHome(home: string) {
  return join(home, ".local", "share", "chatgpt-desktop-account");
}
export async function desktopHead(home: string, link: Link) {
  const dir = desktopHome(home);
  if (!(await lookup(dir, [link])).has(link.thread)) throw Error();
  const latest = await history(dir, (db) => turns(db, link.thread, 1)[0]);
  if (!latest || !["completed", "failed", "interrupted", "cancelled"].includes(latest.status)) throw Error();
  return latest.turn_id;
}

// A queue acknowledgement is not proof of delivery. Only the exact user message
// recorded in this chat after the approved checkpoint may own an answer.
export async function deliveredTurn(
  home: string,
  link: Link,
  id: string,
  prompt: string,
  base: string,
  known?: string,
) {
  const dir = desktopHome(home);
  if (!(await lookup(dir, [link])).has(link.thread)) throw Error();
  return history(dir, (db) => {
    const anchor = db
      .prepare("SELECT rollout_ordinal FROM thread_turns WHERE thread_id=? AND turn_id=?")
      .get(link.thread, base);
    if (!anchor || typeof anchor.rollout_ordinal !== "number") throw Error();
    const records = known
      ? db
          .prepare(
            "SELECT " +
              turnFields +
              " FROM thread_turns WHERE thread_id=? AND turn_id=? AND rollout_ordinal>?",
          )
          .all(link.thread, known, anchor.rollout_ordinal)
      : db
          .prepare(
            "SELECT " +
              turnFields +
              " FROM thread_turns WHERE thread_id=? AND rollout_ordinal>? ORDER BY rollout_ordinal ASC LIMIT 16",
          )
          .all(link.thread, anchor.rollout_ordinal);
    let match: IndexTurn | undefined;
    for (const row of records) {
      const t = turnSchema.parse(row);
      if (!t.first_user_item_id) continue;
      const message = item(db, link.thread, t.turn_id, t.first_user_item_id, "userMessage");
      if (message.clientId !== id) continue;
      const text = z
        .tuple([
          z.strictObject({
            type: z.literal("text"),
            text: z.string(),
            text_elements: z.array(z.unknown()).max(0).optional(),
          }),
        ])
        .parse(message.content);
      if (match || text[0].text !== prompt) throw Error();
      match = t;
    }
    if (!match) {
      if (known) throw Error();
      return;
    }
    return {
      turn: match.turn_id,
      status: match.status,
      activity: activities(db, link.thread, match.turn_id),
      evidence: finalReply(db, link.thread, match),
    };
  });
}
type Cached = { key: string; evidence: Evidence };
export class CodexFeed {
  private cache = new Map<string, Cached>();
  private observed = new Map<string, Pick<CodexUpdate, "checked" | "state" | "at">>();
  private generation = 0;
  observations(active: Set<string>) {
    return this.links
      .filter((l) => active.has(l.project))
      .map((l) => {
        const row = this.observed.get(l.thread);
        return { project: l.project, title: l.title, ...(row ?? { state: "unchecked" as const }) };
      });
  }
  private queue = new Queue();
  private dir: string;
  constructor(
    home: string,
    private links: Link[],
    private readTail = readSaved,
  ) {
    this.dir = desktopHome(home);
  }
  clear() {
    this.generation++;
    this.cache.clear();
    this.observed.clear();
  }
  async check(projects: string[]) {
    const generation = this.generation;
    return this.queue.run(async () => {
      if (generation !== this.generation) return [];
      const selected = this.links.filter((l) => projects.includes(l.project));
      if (!selected.length) return [];
      const paths = await lookup(this.dir, selected).catch(() => new Map<string, string>());
      const updates: CodexUpdate[] = [];
      for (const l of selected) {
        if (generation !== this.generation) break;
        const base = { thread: l.thread, title: l.title, checked: Date.now() };
        try {
          const path = paths.get(l.thread);
          if (!registeredPath(this.dir, path, l.thread)) throw Error();
          if (!(await companion(path))) {
            const archive = path + ".zst";
            if ((await realpath(archive)) !== archive) throw Error();
            const info = await fileIdentity(archive);
            const prior = this.cache.get(l.thread);
            const entry = await history(this.dir, (db) => {
              const t = turns(db, l.thread, 1)[0];
              const key = JSON.stringify(["indexed", info.key, t]);
              return prior?.key === key ? prior : { key, evidence: finalReply(db, l.thread, t) };
            });
            if ((await companion(path)) || (await fileIdentity(archive)).key !== info.key) throw Error();
            this.cache.set(l.thread, entry);
            updates.push({ ...base, ...entry.evidence });
            continue;
          }
          if ((await realpath(path)) !== path) throw Error();
          const meta = await fileIdentity(path);
          const cached = this.cache.get(l.thread);
          const evidence =
            cached?.key === meta.key ? cached.evidence : await this.readTail(path, l.thread, meta);
          this.cache.set(l.thread, { key: meta.key, evidence });
          updates.push({ ...base, ...evidence });
        } catch {
          this.cache.delete(l.thread);
          updates.push({ ...base, state: "unavailable", tools: [] });
        }
      }
      // Reading was revoked while a file was in flight. Drop the whole
      // run even if a subsequent settings change already re-enabled it.
      if (generation !== this.generation) {
        this.cache.clear();
        return [];
      }
      for (const row of updates)
        this.observed.set(row.thread, {
          state: row.state,
          checked: row.checked,
          at: row.state === "saved" ? row.at : undefined,
        });
      return updates.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    });
  }
}
async function readSaved(path: string, thread: string, meta: { key: string; size: number }) {
  const h = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const verify = async () => {
      const s = await h.stat({ bigint: true });
      if (
        !s.isFile() ||
        s.nlink !== 1n ||
        [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":") !== meta.key
      )
        throw Error();
    };
    await verify();
    const start = Math.max(0, meta.size - tailBytes);
    const buf = Buffer.alloc(meta.size - start);
    if ((await h.read(buf, 0, buf.length, start)).bytesRead !== buf.length) throw Error();
    await verify();
    if ((await realpath(path)) !== path || (await fileIdentity(path)).key !== meta.key) throw Error();
    const offset = start ? buf.indexOf(10) + 1 : 0;
    if (start && !offset) return { state: "unconfirmed", tools: [] } as Evidence;
    return parseTail(thread, new TextDecoder("utf-8", { fatal: true }).decode(buf.subarray(offset)));
  } finally {
    await h.close();
  }
}
