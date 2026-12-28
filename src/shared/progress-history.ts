import { z } from "zod";

// The old { name, at, percent, basis } rows remain valid. New rows retain
// only numeric evidence, opaque identifiers and dates, never task titles,
// repository paths, proposal text or activity contents.
export const progressMethod = z.enum([
  "auto",
  "tasks",
  "milestones",
  "weighted",
  "manual",
  "agent",
  "github",
  "hybrid",
]);
const percent = z.number().int().min(0).max(100);
const count = z.number().int().min(0).max(200_000_000);
const part = z.discriminatedUnion("source", [
  z.object({ source: z.literal("tasks"), done: count, total: count, excluded: z.number().int().min(1).max(2000).optional() }).strict(),
  z.object({ source: z.enum(["milestones", "weighted"]), done: count, total: count }).strict(),
  z.object({ source: z.literal("manual"), value: percent }).strict(),
  z
    .object({
      source: z.literal("github"),
      provider: z.enum(["github", "gitlab"]),
      number: z.number().int().positive().optional(),
      done: count,
      total: count,
      paused: z.literal(true).optional(),
    })
    .strict(),
  z
    .object({
      source: z.literal("agent"),
      report: z
        .object({
          id: z.string().uuid(),
          approved: percent,
          proposed: percent,
          observedAt: z.string().datetime({ offset: true }),
        })
        .strict()
        .nullable(),
    })
    .strict(),
]);
export type ProgressPart = z.infer<typeof part>;

// A rounded 99.5% must never release a dependent project or silence a reminder.
export function displayedProgress(value: number) {
  return value < 100 ? Math.min(99, Math.round(value)) : Math.round(value);
}
export function componentPercent(input: ProgressPart) {
  if (input.source === "manual") return input.value;
  if (input.source === "agent") return input.report?.approved ?? null;
  if (input.source === "github" && input.paused) return null;
  return input.total ? (100 * input.done) / input.total : null;
}
export function progressMean(parts: ProgressPart[]) {
  const values = parts.map(componentPercent).filter((value) => value !== null);
  return values.length ? values.reduce((sum, n) => sum + n, 0) / values.length : null;
}
const calculation = z
  .object({
    method: progressMethod,
    parts: z.array(part).min(1).max(5),
    scope: z.string().regex(/^[a-f0-9]{24}$/),
  })
  .strict()
  .refine(({ method, parts }) => {
    if (parts.some((v) => "total" in v && v.done > v.total)) return false;
    const keys = new Set(parts.map((p) => p.source));
    if (keys.size !== parts.length) return false;
    if (parts.some(v => v.source === "tasks" && v.excluded) && (method !== "hybrid" || !keys.has("weighted"))) return false;
    if (method === "hybrid") return !keys.has("milestones");
    return (
      keys.size === 1 && (method === "auto" ? keys.has("tasks") || keys.has("milestones") : keys.has(method))
    );
  });
export type ProgressCalculation = z.infer<typeof calculation>;
export const historyItem = z
  .object({
    name: z.string().max(48),
    at: z.string().datetime(),
    percent: percent.nullable(),
    basis: z.string().max(180),
    calculation: calculation.optional(),
    reconciled: z.literal(true).optional(),
  })
  .strict()
  .refine((p) => {
    if (!p.calculation) return !p.reconciled;
    const raw = progressMean(p.calculation.parts);
    return (raw === null ? null : displayedProgress(raw)) === p.percent;
  });
export type ProgressPoint = z.infer<typeof historyItem>;
export const historyLimit = 2400;

type Components = Pick<ProgressCalculation, "method" | "parts">;

// Parsing an export can reorder object keys, and reselecting a hybrid input
// can change the list order. Neither changes the evidence.
export function sameInputs(a: Components, b: Components) {
  if (a.method !== b.method || a.parts.length !== b.parts.length) return false;
  return a.parts.every((first) => {
    const second = b.parts.find((o) => o.source === first.source);
    if (!second) return false;
    if (first.source === "manual") return second.source === "manual" && first.value === second.value;
    if (first.source === "agent")
      return (
        second.source === "agent" &&
        first.report?.id === second.report?.id &&
        first.report?.approved === second.report?.approved &&
        first.report?.proposed === second.report?.proposed &&
        first.report?.observedAt === second.report?.observedAt
      );
    if (first.source === "tasks" && second.source === "tasks" && first.excluded !== second.excluded) return false;
    if (!("done" in second) || first.done !== second.done || first.total !== second.total) return false;
    return (
      first.source !== "github" ||
      (second.source === "github" &&
        first.provider === second.provider &&
        first.number === second.number &&
        first.paused === second.paused)
    );
  });
}
export function matchesReading(row: ProgressPoint, current: Components & { value: number | null }) {
  return (
    row.percent === current.value &&
    !row.reconciled &&
    (!row.calculation || sameInputs(row.calculation, current))
  );
}

function legacyBase(row: ProgressPoint) {
  if (!row.basis || row.calculation?.method === "hybrid") return;
  if (["Manual estimate", "Reviewed report"].includes(row.basis)) return row.basis;
  return row.basis.match(/^\d+ \/ (\d[\d,\s.]* (?:tasks?|milestones?|points?))$/)?.[1];
}

// Equal percentages alone do not mean two measurements are comparable.
// Older files only provide their displayed unit and denominator.
export function comparableProgress(a: ProgressPoint, b: ProgressPoint) {
  if (a.name !== b.name || a.percent === null || b.percent === null || a.reconciled || b.reconciled)
    return false;
  if (!a.calculation || !b.calculation) {
    const unit = legacyBase(a);
    return !!unit && unit === legacyBase(b);
  }
  const first = a.calculation,
    next = b.calculation;
  return (
    first.method === next.method &&
    first.scope === next.scope &&
    first.parts.length === next.parts.length &&
    first.parts.every((part) => {
      const other = next.parts.find((input) => input.source === part.source);
      if (!other || (componentPercent(part) === null) !== (componentPercent(other) === null)) return false;
      if ("total" in part && (!("total" in other) || other.total !== part.total)) return false;
      return (
        part.source !== "github" ||
        (other.source === "github" && part.provider === other.provider && part.number === other.number)
      );
    })
  );
}
