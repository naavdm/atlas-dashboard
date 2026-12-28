import { z } from "zod";
import type { Connections } from "./connections";

// A one-shot owner request. The server never accepts paths, raw thread IDs,
// SQL, timestamps to search or instructions to inspect more than one record.
const count = z.int().nonnegative();
export const counterDatesRequest = z
  .object({
    consent: z.literal("read-one-counter-tail"),
    source: z.uuid(),
    connectionRevision: z.uuid(),
    updated: count.positive(),
    id: z.string().regex(/^codex:[0-9a-f]{20}$/),
    at: z.iso.datetime(),
    total: count.positive(),
    plannerRevision: count,
    todoRevision: count,
    project: z
      .string()
      .max(160)
      .regex(/^[^\x00-\x1f\x7f]*$/),
    zone: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[A-Za-z][A-Za-z0-9._+/-]*$/),
  })
  .strict();
export type CounterDatesRequest = z.infer<typeof counterDatesRequest>;

export const counterDatesReply = z
  .object({
    first: z.iso.date(),
    last: z.iso.date(),
    tail: z.boolean(),
    opening: count,
    across: count,
    days: z.array(z.tuple([z.iso.date(), count.positive()])).max(1024),
    total: count.positive(),
  })
  .strict()
  .refine(
    ({ first, last, opening, across, days, total }) =>
      first <= last &&
      opening < total &&
      (!across || first !== last) &&
      days.every(([day], i) => day >= first && day <= last && (!i || days[i - 1][0] < day)) &&
      days.reduce((sum, [, n]) => sum + n, opening + across) === total,
  );
export type CounterDatesReply = z.infer<typeof counterDatesReply>;

// An enabled, incomplete second Codex source cannot rule out a second,
// potentially conflicting copy. Never follow an unverified origin.
export function selectedCounter(
  sources: Connections,
  key: Pick<CounterDatesRequest, "source" | "id" | "at" | "total">,
) {
  if (sources.preview || !sources.homeAvailable) return;
  const codex = sources.sources.filter((s) => s.config.enabled && s.config.source === "codex");
  const source = codex.find((s) => s.config.id === key.source);
  if (
    !source?.updated ||
    !source.configRevision ||
    codex.some((s) => s.error || !s.updated || !s.data?.countersRead || s.data.countersPartial)
  )
    return;
  const matches = codex.flatMap((s) => s.data!.usage.filter((row) => row.id === key.id));
  const row = matches[0];
  if (
    matches.length !== 1 ||
    !source.data!.usage.includes(row) ||
    row.at !== key.at ||
    row.total !== key.total ||
    row.id !== "codex:" + row.session ||
    row.tokenState ||
    row.conflict ||
    !row.total
  )
    return;
  return { source, row, updated: source.updated, connectionRevision: source.configRevision };
}
