import { z } from "zod";
import { credentialText } from "../shared/credential-text";
import type { Snapshot } from "./contracts";

// A file is a hint supplied by its owner. It never grants access to a service.
const clean = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((t) => t === t.trim() && !/[\p{Cc}\p{Cf}<>]/u.test(t) && !credentialText(t));
const thread = z.uuid().regex(/^[0-9a-f-]{36}$/);
const group = z.string().regex(/^[a-zA-Z0-9_-]{1,120}$/);
const stamp = z.int().positive().max(8640000000000000);
const item = z.strictObject({ thread, title: clean(180), updated: stamp });
const listCheck = z.strictObject({
  anchor: thread,
  checked: stamp,
  state: z.enum(["matched", "missing", "invalid", "expired", "account", "mismatch", "older"]),
});
export type ListCheck = z.infer<typeof listCheck>;
export const reference = item
  .extend({
    source: group,
    project: z.uuid(),
    observed: stamp,
    seen: stamp.optional(),
    // Assigned only by the local reader after checking the chosen account.
    retry: z
      .strictObject({
        owner: z.string().regex(/^[0-9a-f]{64}$/),
        attempted: stamp,
        list: listCheck.optional(),
      })
      .optional(),
  })
  .refine((r) => r.updated <= r.observed && (r.seen === undefined || r.seen <= r.updated));
export type Reference = z.infer<typeof reference>;
const selected = z
  .array(item)
  .min(1)
  .max(64)
  .refine((items) => new Set(items.map((i) => i.thread)).size === items.length);
const section = z.strictObject({ id: group, label: clean(120), chats: selected });
export const referenceFile = z
  .strictObject({
    format: z.literal("atlas-chat-references/1"),
    observed: stamp,
    groups: z.array(section).min(1).max(64),
  })
  .refine((f) => {
    const rows = f.groups.flatMap((g) => g.chats);
    return (
      f.observed <= Date.now() + 30000 &&
      rows.length <= 64 &&
      rows.every((r) => r.updated <= f.observed) &&
      new Set(f.groups.map((g) => g.id)).size === f.groups.length &&
      new Set(rows.map((c) => c.thread)).size === rows.length
    );
  });
export type ReferenceFile = z.infer<typeof referenceFile>;
const destination = { project: z.uuid(), name: clean(120) };
export const saveReferences = z
  .strictObject({
    type: z.literal("saveReferences"),
    ...destination,
    source: group,
    observed: stamp,
    chats: selected,
  })
  .refine((v) => v.observed <= Date.now() + 30000 && v.chats.every((c) => c.updated <= v.observed));
export const trackReferences = z.strictObject({
  type: z.literal("trackReferences"),
  ...destination,
  threads: z
    .array(thread)
    .min(1)
    .max(64)
    .refine((a) => a.length === new Set(a).size),
});
export const watchReferences = z.strictObject({
  type: z.literal("watchReferences"),
  accountFrom: thread,
  targets: z
    .array(z.strictObject({ thread, ...destination }))
    .min(1)
    .max(64)
    .refine((rows) => new Set(rows.map((r) => r.thread)).size === rows.length),
});
export const stopMatching = z.strictObject({
  type: z.literal("stopMatching"),
  threads: z
    .array(thread)
    .min(1)
    .max(64)
    .refine((ids) => new Set(ids).size === ids.length),
});
export const watchList = watchReferences.extend({ type: z.literal("watchList") });
export const stopList = stopMatching.extend({ type: z.literal("stopList") });
export const checkList = stopMatching.extend({ type: z.literal("checkList") });
export const reviewReference = z.strictObject({ type: z.literal("reviewReference"), thread, updated: stamp });
export function changedDate(r: Pick<Reference, "updated" | "seen">) {
  return r.seen !== undefined && r.seen < r.updated;
}
// Retain the first unreviewed baseline across file checks and later desktop matches.
export function updateDate(r: Reference, updated: number, observed: number) {
  if (updated > r.updated) r.seen ??= r.updated;
  r.updated = updated;
  r.observed = observed;
}
export const dropReference = z.strictObject({ type: z.literal("dropReference"), thread });
export function referenceSummary(s: Snapshot, project: string) {
  if (!s.settings.share || !s.settings.shareReferences) return;
  const active = new Set(
    s.brief.projects.filter((p) => !p.parked && (!project || p.key === project)).map((p) => p.key),
  );
  const rows = (s.references ?? []).filter((r) => active.has(r.project));
  if (!rows.length) return;
  return {
    source:
      "Imported ChatGPT metadata. No verified current access. Never claim these chats were read, are up to date, or accept messages.",
    count: rows.length,
    newerImportedDates: rows.filter(changedDate).length,
    waitingForDesktopMatch: s.config?.catalogue ? rows.filter((r) => r.attempted).length : 0,
    ...(project
      ? {
          latest: rows
            .sort((a, b) => b.updated - a.updated)
            .slice(0, 6)
            .map((r) => ({
              title: r.title,
              changedSinceReview: changedDate(r),
              updated: new Date(r.updated).toISOString(),
              observed: new Date(r.observed).toISOString(),
            })),
        }
      : {}),
  };
}
