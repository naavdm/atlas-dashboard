// Optional, metadata-only enrichment of the existing thread totals. The local
// reader opens a bounded tail, never sends rollout bytes across the worker
// boundary and never decodes a message or tool result as JSON.
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, join, normalize, relative, sep } from "node:path";
import { z } from "zod";
import { fileKey, type UsageIndex } from "./usage-index";
import type { UsageRow } from "../shared/connections";

const natural = z.number().int().nonnegative().safe();
const counter = z.object({
  total_tokens: natural,
  input_tokens: natural,
  output_tokens: natural,
  cached_input_tokens: natural.optional(),
  cache_write_input_tokens: natural.optional(),
  reasoning_output_tokens: natural.optional(),
});
const marker = Buffer.from('"type":"event_msg","payload":{"type":"token_count",');
const field = Buffer.from('"total_token_usage":');
const tailBytes = 256 * 1024;
export const detailLimit = 128;

export function tokenParts(bytes: Buffer, total: number, fullStart = true) {
  // Only the most recent complete matching event is relevant. Old snapshots
  // are not partial measurements and must never be added together.
  const at = bytes.lastIndexOf(marker);
  if (at < 1) return;
  const head = bytes.lastIndexOf(10, at - 1) + 1;
  if (
    (!head && !fullStart) ||
    at - head > 96 ||
    !/^\{"timestamp":"[0-9T:Z.+-]+",(?:"[a-z_]{1,32}":\d{1,20},)?$/.test(bytes.toString("utf8", head, at))
  )
    return;
  const end = bytes.indexOf(10, at);
  const fragment = bytes.subarray(at, Math.min(end === -1 ? bytes.length : end, at + 2048));
  const key = fragment.indexOf(field, marker.length);
  if (key < 0) return;
  const start = key + field.length,
    finish = fragment.indexOf(125, start);
  if (finish < 0 || finish - start > 600 || fragment[start] !== 123) return;
  const text = fragment.toString("utf8", start, finish + 1);
  if (!/^\{(?:"[a-z_]+":\d+,)*"[a-z_]+":\d+\}$/.test(text)) return;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return;
  }
  const read = counter.safeParse(raw);
  if (!read.success) return;
  const v = read.data;
  if (
    v.total_tokens !== total ||
    v.input_tokens + v.output_tokens !== total ||
    (v.cached_input_tokens ?? 0) + (v.cache_write_input_tokens ?? 0) > v.input_tokens ||
    (v.reasoning_output_tokens ?? 0) > v.output_tokens
  )
    return;
  return {
    input: v.input_tokens,
    output: v.output_tokens,
    cacheRead: v.cached_input_tokens ?? null,
    cacheWrite: v.cache_write_input_tokens ?? null,
    reasoning: v.reasoning_output_tokens ?? null,
  };
}

export type Detail = { row: UsageRow; id: unknown; path: unknown };
export async function enrich(dir: string, candidates: Detail[], previous?: UsageIndex["details"]) {
  const next: NonNullable<UsageIndex["details"]> = new Map();
  let reused = 0;
  for (const { row, path, id } of candidates.slice(0, detailLimit)) {
    try {
      if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) continue;
      if (typeof path !== "string" || !isAbsolute(path) || path.length > 4096 || path !== normalize(path))
        continue;
      const rel = relative(join(dir, "sessions"), path).split(sep).join("/");
      if (
        !/^\d{4}\/\d\d\/\d\d\/rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-[a-f0-9-]{36}\.jsonl$/.test(rel) ||
        !rel.endsWith("-" + id + ".jsonl") ||
        (await realpath(path)) !== path
      )
        continue;
      const meta = await lstat(path);
      if (!meta.isFile() || meta.nlink !== 1 || !meta.size) continue;
      const file = await open(
        path,
        constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
      );
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.dev !== meta.dev || stat.ino !== meta.ino || stat.nlink !== 1) continue;
        const fingerprint = fileKey(path, stat, id + ":" + row.total);
        const snapshot = previous?.get(fingerprint);
        if (snapshot) {
          reused++;
          Object.assign(row, snapshot);
          next.set(fingerprint, snapshot);
          continue;
        }
        const n = Math.min(stat.size, tailBytes);
        const buf = Buffer.alloc(n);
        const read = await file.read(buf, 0, n, stat.size - n);
        if (read.bytesRead !== n) continue;
        const parts = tokenParts(buf, row.total, stat.size === n);
        if (parts) {
          Object.assign(row, parts);
          next.set(fingerprint, parts);
        }
      } finally {
        await file.close();
      }
    } catch {
      /* Missing, rotated or incompatible file. Keep the database total. */
    }
  }
  return { next, reused };
}
