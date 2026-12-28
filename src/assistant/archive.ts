import { z } from "zod";
import { credentialText } from "../shared/credential-text";

// A page boundary in the original history is a Unicode code point offset,
// not a UTF-16 position, byte offset or transcript turn boundary.
const speaker = z.enum(["user", "assistant"]);
const coverage = z.enum(["saved_from_start", "partial", "legacy_tail"]);
const offset = z.number().min(0).max(86_400_000);
const position = z.int().min(0).max(1999);
const total = z.int().min(1).max(2000);
const revision = z.int().min(1).max(100_000);
const header = z.object({
  id: z.uuid(),
  startedAt: z.iso.datetime({ offset: true }),
  coverage,
  revision,
  retainedLines: total,
});
const lineFields = { line: position, role: speaker, startMs: offset, source: z.literal("typed").optional() };
const row = z
  .strictObject({
    ...lineFields,
    delta: z
      .string()
      .min(1)
      .max(3000)
      .refine(
        (t) =>
          !!t.trim() &&
          !credentialText(t) &&
          !/<(?:think|analysis|reasoning)\b/i.test(t) &&
          !/[\uD800-\uDFFF]/u.test(t),
      ),
  })
  .refine((l) => !l.source || l.role === "user");
const fragment = z
  .object({
    ...lineFields,
    delta: z.string().min(1).max(3000),
    fromChar: z.int().min(0).max(2999),
    toChar: z.int().min(1).max(3000),
    totalChars: z.int().min(1).max(3000),
    endMs: offset,
  })
  .refine(
    (f) =>
      f.endMs >= f.startMs &&
      (!f.source || f.role === "user") &&
      f.toChar <= f.totalChars &&
      f.toChar === f.fromChar + Array.from(f.delta).length,
  );
const page = z.object({
  source: z.literal("private-atlas-call-history"),
  historicalDialogueOnly: z.literal(true),
  call: header,
  lines: z.array(fragment).min(1).max(12),
});
export const archiveInfo = z.strictObject({
  group: z.string().regex(/^[a-f0-9]{64}$/),
  started: z.int().min(0).max(8640000000000000),
  revision,
  coverage,
  total,
  line: position,
  role: speaker,
  typed: z.boolean(),
});
export const reviewedCall = z
  .strictObject({
    call: header.strict(),
    lines: z.array(row).min(1).max(50),
  })
  .refine(({ call, lines }) =>
    lines.every((l, i) => l.line < call.retainedLines && (!i || l.line > lines[i - 1].line)),
  );
export type ReviewedCall = z.infer<typeof reviewedCall>;

const error = () => Error("Use matching history pages from one private call and one revision.");
export function reviewPages(files: unknown[]) {
  if (!files.length || files.length > 256) throw error();
  let call: ReviewedCall["call"] | undefined;
  type Piece = z.infer<typeof fragment>;
  const pending = new Map<number, { first: Piece; parts: string[]; filled: number }>();
  for (const file of files) {
    const result = page.safeParse(file);
    if (!result.success) throw error();
    const data = result.data;
    if (!call) call = data.call;
    if (JSON.stringify(call) !== JSON.stringify(data.call)) throw error();
    for (const f of data.lines) {
      if (f.line >= call.retainedLines) throw error();
      let record = pending.get(f.line);
      if (!record) {
        record = { first: f, parts: [], filled: 0 };
        pending.set(f.line, record);
      }
      const { first, parts } = record;
      if (
        first.role !== f.role ||
        first.startMs !== f.startMs ||
        first.endMs !== f.endMs ||
        first.totalChars !== f.totalChars ||
        first.source !== f.source
      )
        throw error();
      let index = f.fromChar;
      for (const char of f.delta) {
        if (parts[index] !== undefined && parts[index] !== char) throw error();
        if (parts[index] === undefined) record.filled++;
        parts[index++] = char;
      }
    }
  }
  if (!call) throw error();
  const lines: ReviewedCall["lines"] = [];
  let incomplete = 0,
    excluded = 0;
  for (const [line, { first, parts, filled }] of [...pending].sort(([a], [b]) => a - b)) {
    if (filled !== first.totalChars) {
      incomplete++;
      continue;
    }
    const delta = parts.join("");
    const item = row.safeParse({
      line,
      role: first.role,
      source: first.source,
      startMs: first.startMs,
      delta,
    });
    if (!item.success) {
      excluded++;
      continue;
    }
    lines.push(item.data);
  }
  return { call, lines, incomplete, excluded, missing: call.retainedLines - pending.size };
}

// Older hand-picked excerpts without line positions remain eligible as notes.
// A malformed or incomplete numbered page may never fall back to loose notes.
export function numberedPage(raw: unknown) {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Record<string, unknown>;
  const call = obj.call;
  return (
    !!(call && typeof call === "object" && ("revision" in call || "retainedLines" in call)) ||
    (Array.isArray(obj.lines) &&
      obj.lines.some(
        (l) => l && typeof l === "object" && ["line", "fromChar", "toChar", "totalChars"].some((k) => k in l),
      ))
  );
}
