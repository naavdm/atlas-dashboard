// Isolated worker only. No path, line of JSONL, high-resolution time or
// cumulative sample leaves this module. This never updates the usage index.
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { z } from "zod";
import type { UsageRow } from "../shared/usage-row";
import { counterDatesReply } from "../shared/counter-dates";

const prefix = Buffer.from('{"timestamp":"');
const sequence = Buffer.from('"sequence":');
const marker = Buffer.from('"type":"event_msg","payload":{"type":"token_count",');
const emptyInfo = Buffer.from('"info":null');
const body = Buffer.from('"info":{"total_token_usage":{');
const controls = ['"timestamp"', '"payload"', '"info"', '"type"', '"total_token_usage"'].map((s) =>
  Buffer.from(s),
);
const fields = {
  total: "total_tokens",
  input: "input_tokens",
  output: "output_tokens",
  cacheRead: "cached_input_tokens",
  cacheWrite: "cache_write_input_tokens",
  reasoning: "reasoning_output_tokens",
};
type Counters = Record<keyof typeof fields, number | undefined>;
const keys = Object.entries(fields).map(
  ([field, name]) => [field as keyof Counters, Buffer.from('"' + name + '":')] as const,
);
const iso = z.iso.datetime({ offset: true });
const digits = (n: number) => n >= 48 && n <= 57;
const begins = (line: Buffer, at: number, key: Buffer) => line.subarray(at, at + key.length).equals(key);

// Verify closure and reject duplicate envelope fields. A provider may
// include optional rate-limit metadata. Never decode those string values.
function verifySuffix(suffix: Buffer) {
  if (suffix.equals(Buffer.from("}}}"))) return;
  if (controls.some((key) => suffix.includes(key))) throw Error();
  let shape = '{"payload":{"info":{"counter":0',
    quoted = false;
  for (const byte of suffix) {
    if (byte === 92 || byte < 32) throw Error();
    if (byte === 34) quoted = !quoted;
    else if (quoted) continue;
    else if (!digits(byte) && !"{}[]:,.-+Ee trufalsn".includes(String.fromCharCode(byte))) throw Error();
    shape += String.fromCharCode(byte);
  }
  JSON.parse(shape);
}

function sample(line: Buffer) {
  const head = line.subarray(0, 192);
  const pos = head.indexOf(marker);
  if (pos < 0) {
    // Refuse an incompatible total event instead of bridging across it.
    if (head.includes('"event_msg"') && head.includes('"token_count"')) throw Error();
    return;
  }
  if (line.length > 8192 || pos > 96 || !begins(line, 0, prefix)) throw Error();
  const end = line.indexOf(34, prefix.length);
  if (end < 0 || end >= pos || line[end + 1] !== 44) throw Error();
  for (const c of line.subarray(prefix.length, end))
    if (!digits(c) && ![45, 58, 84, 90, 46, 43].includes(c)) throw Error();
  const at = Date.parse(iso.parse(line.toString("ascii", prefix.length, end)));
  let p = end + 2;
  if (p !== pos) {
    if (!begins(line, p, sequence)) throw Error();
    p += sequence.length;
    if (!digits(line[p]) || (line[p] === 48 && digits(line[p + 1]))) throw Error();
    while (digits(line[p])) p++;
    if (line[p++] !== 44 || p !== pos) throw Error();
  }
  p += marker.length;
  // A rate-limit update can carry no measurement at all. Never interpret
  // null as a counter reset or a zero-valued observation.
  if (begins(line, p, emptyInfo)) {
    const suffix = line.subarray(p + emptyInfo.length);
    if (suffix[0] !== 44 && suffix[0] !== 125) throw Error();
    verifySuffix(Buffer.concat([Buffer.from("}"), suffix]));
    return;
  }
  if (!begins(line, p, body)) throw Error();
  p += body.length;
  const counts = {} as Counters;
  // Match exact keys and digits in bytes. No generic JSON decoder is
  // applied to any line, message, tool result or arbitrary field.
  while (true) {
    const key = keys.find(([, bytes]) => begins(line, p, bytes));
    if (!key || counts[key[0]] !== undefined) throw Error();
    p += key[1].length;
    if (!digits(line[p]) || (line[p] === 48 && digits(line[p + 1]))) throw Error();
    let value = 0;
    while (digits(line[p])) value = value * 10 + (line[p++] - 48);
    if (!Number.isSafeInteger(value)) throw Error();
    counts[key[0]] = value;
    if (line[p] === 125) break;
    if (line[p++] !== 44) throw Error();
  }
  verifySuffix(line.subarray(p + 1));
  const { input, output, total, cacheRead = 0, cacheWrite = 0, reasoning = 0 } = counts;
  if (
    input === undefined ||
    output === undefined ||
    total === undefined ||
    input + output !== total ||
    cacheRead + cacheWrite > input ||
    reasoning > output
  )
    throw Error();
  return { at, counts, total };
}

function group(bytes: Buffer, tail: boolean, row: UsageRow, zone: string) {
  const calendar = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  // SQLite session stamps can have whole-second precision.
  const earliest = row.startedAt ? Date.parse(row.startedAt) : 1;
  const latest = Date.parse(row.at);
  const ceiling = Math.min(Date.now(), latest + (latest % 1000 ? 0 : 999));
  const days = new Map<string, number>();
  let first = "",
    last = "",
    opening = 0,
    across = 0,
    seen = 0;
  let previous: ReturnType<typeof sample>;
  if (bytes.at(-1) !== 10) throw Error();
  let start = tail ? bytes.indexOf(10) + 1 : 0;
  while (start < bytes.length) {
    const end = bytes.indexOf(10, start);
    const current = sample(bytes.subarray(start, bytes[end - 1] === 13 ? end - 1 : end));
    start = end + 1;
    if (!current) continue;
    if (++seen > 1024 || !Number.isSafeInteger(current.at) || current.at < earliest || current.at > ceiling)
      throw Error();
    const day = calendar.format(current.at);
    if (!previous) {
      first = day;
      opening = current.total;
    } else {
      if (current.at < previous.at || day < last) throw Error();
      const delta = current.total - previous.total;
      for (const [field] of keys) {
        const a = previous.counts[field],
          b = current.counts[field];
        if (
          (a === undefined) !== (b === undefined) ||
          (a !== undefined && b! < a) ||
          ((current.at === previous.at || delta === 0) && a !== b)
        )
          throw Error();
      }
      if (day !== last) across += delta;
      else if (delta) days.set(day, (days.get(day) ?? 0) + delta);
    }
    previous = current;
    last = day;
  }
  if (
    !previous ||
    previous.total !== row.total ||
    keys.some(([field]) => row[field] !== null && row[field] !== previous!.counts[field])
  )
    throw Error();
  return counterDatesReply.parse({ first, last, tail, opening, across, days: [...days], total: row.total });
}

export async function inspectRollout(dir: string, id: string, file: unknown, row: UsageRow, zone: string) {
  if (
    typeof file !== "string" ||
    file.length > 4096 ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
  )
    throw Error();
  const base = join(dir, "sessions");
  const path = relative(base, file);
  // Only an exact canonical path under this source. Validate lexically
  // before making any system calls with a database-provided filename.
  if (
    file !== join(base, path) ||
    !/^\d{4}\/\d\d\/\d\d\/rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-[a-f0-9-]{36}\.jsonl$/.test(
      path.split(sep).join("/"),
    ) ||
    !path.endsWith("-" + id + ".jsonl")
  )
    throw Error();
  const identity = async () => {
    let directory = dir;
    for (const part of ["sessions", ...path.split(sep).slice(0, -1)]) {
      directory = join(directory, part);
      if (!(await lstat(directory)).isDirectory()) throw Error();
    }
    if ((await realpath(file)) !== file) throw Error();
    return lstat(file, { bigint: true });
  };
  const initial = await identity();
  function verify(stat: typeof initial) {
    if (
      !stat.isFile() ||
      stat.nlink !== 1n ||
      !stat.size ||
      stat.size > BigInt(Number.MAX_SAFE_INTEGER) ||
      stat.dev !== initial.dev ||
      stat.ino !== initial.ino ||
      stat.size !== initial.size ||
      stat.mtimeNs !== initial.mtimeNs ||
      stat.ctimeNs !== initial.ctimeNs
    )
      throw Error();
  }
  verify(initial);
  const handle = await open(
    file,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  const size = Number(initial.size);
  const bytes = Buffer.alloc(Math.min(size, 256 * 1024));
  try {
    verify(await handle.stat({ bigint: true }));
    if ((await handle.read(bytes, 0, bytes.length, size - bytes.length)).bytesRead !== bytes.length)
      throw Error();
    const reply = group(bytes, bytes.length !== size, row, zone);
    verify(await handle.stat({ bigint: true }));
    verify(await identity());
    return reply;
  } finally {
    bytes.fill(0);
    await handle.close();
  }
}
