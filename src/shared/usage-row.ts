import { z } from "zod";
const label = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^\x00-\x1f\x7f]*$/);
const at = z.string().datetime({ offset: true });
const nonnegative = z.number().finite().min(0).max(1e16);

export const usageRow = z
  .object({
    id: label(96).min(1),
    at,
    provider: label(100).min(1),
    model: label(100),
    agent: label(96),
    startedAt: at.optional(),
    jobId: label(100).optional(),
    elapsed: z.number().int().nonnegative().optional(),
    project: label(96),
    pathKeys: z
      .array(z.string().regex(/^[0-9a-f]{64}$/))
      .max(24)
      .optional(),
    repoKey: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    cacheWrite1h: z.int().nonnegative().optional(),
    upstream: z
      .string()
      .regex(/^(?:openai|claude):[0-9a-f]{20}$/)
      .optional(),
    activity: z.enum(["subagent", "automation"]).optional(),
    session: label(128),
    total: nonnegative,
    tokenState: z.enum(["partial", "missing"]).optional(),
    conflict: z.boolean().optional(),
    input: nonnegative.nullable(),
    output: nonnegative.nullable(),
    cacheRead: nonnegative.nullable(),
    cacheWrite: nonnegative.nullable(),
    reasoning: nonnegative.nullable(),
    calls: nonnegative.nullable(),
    tools: nonnegative.nullable(),
    cost: nonnegative.nullable(),
    kind: z.enum(["billed", "estimate", "subscription", "unknown"]),
  })
  .strict();
export type UsageRow = z.infer<typeof usageRow>;

export const counter = (n: unknown) =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;

export function cacheCreation(value: unknown, cacheWrite: number | null) {
  if (value == null) return {};
  const split = value as Record<string, unknown>;
  const short = counter(split.ephemeral_5m_input_tokens);
  const long = counter(split.ephemeral_1h_input_tokens);
  if (short === null || long === null || short + long !== cacheWrite) throw Error();
  return { cacheWrite1h: long };
}
