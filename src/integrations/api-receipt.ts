import type { ApiReader as Format } from "../shared/api-recording";
import { credentialText } from "../shared/credential-text";
import { cacheCreation, usageRow, type UsageRow } from "../shared/usage-row";
import { createHash } from "node:crypto";
import { z } from "zod";

const clean = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\x00-\x1f\x7f]+$/);
const hash = (id: string) => createHash("sha256").update(id).digest("hex").slice(0, 20);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const optional = count.nullish().transform((n) => n ?? null);
const time = z.string().datetime({ offset: true });
const tags = z.object({
  at: time.optional(),
  agent: clean(96).optional(),
  project: clean(96).optional(),
  session: clean(256).optional(),
});
const openai = z.object({
  object: z.enum(["response", "chat.completion"]),
  id: clean(256),
  model: clean(100).optional(),
  created: count.optional(),
  created_at: count.optional(),
  usage: z.object({
    total_tokens: count,
    input_tokens: optional,
    output_tokens: optional,
    prompt_tokens: optional,
    completion_tokens: optional,
    input_tokens_details: z.object({ cached_tokens: optional, cache_write_tokens: optional }).nullish(),
    output_tokens_details: z.object({ reasoning_tokens: optional }).nullish(),
    prompt_tokens_details: z.object({ cached_tokens: optional }).nullish(),
    completion_tokens_details: z.object({ reasoning_tokens: optional }).nullish(),
  }),
});
const anthropic = z.object({
  type: z.literal("message"),
  id: clean(256),
  model: clean(100).optional(),
  usage: z.object({
    input_tokens: count,
    output_tokens: count,
    cache_creation_input_tokens: optional,
    cache_creation: z.unknown().optional(),
    cache_read_input_tokens: optional,
  }),
});
const gemini = z.object({
  responseId: clean(256),
  modelVersion: clean(100).optional(),
  createTime: time.optional(),
  usageMetadata: z.object({
    totalTokenCount: count,
    promptTokenCount: optional,
    candidatesTokenCount: optional,
    cachedContentTokenCount: optional,
    thoughtsTokenCount: optional,
  }),
});

const generation = z.object({
  id: clean(256).refine((v) => v.startsWith("gen-")),
  created_at: time,
  model: clean(100),
  is_byok: z.boolean().nullish(),
  total_cost: z.number().finite().min(0).max(1e12).nullish(),
  native_tokens_prompt: count,
  native_tokens_completion: count,
  native_tokens_cached: optional,
  native_tokens_reasoning: optional,
  session_id: clean(256).nullish(),
  upstream_id: clean(256).nullish(),
});
const router = z.union([z.object({ data: generation }).transform((v) => v.data), generation]);

function decode(format: Format, raw: unknown) {
  if (format === "openrouterFile") {
    const row = router.parse(raw);
    const total = row.native_tokens_prompt + row.native_tokens_completion;
    if (
      !Number.isSafeInteger(total) ||
      (row.native_tokens_cached ?? 0) > row.native_tokens_prompt ||
      (row.native_tokens_reasoning ?? 0) > row.native_tokens_completion
    )
      throw Error();
    // An upstream id can match one separately imported provider response.
    // Unknown formats never merge. Neither upstream id nor generation id is returned.
    const upstream = row.upstream_id ?? "";
    const key = /^(?:chatcmpl-|resp_)/.test(upstream) ? "openai:" : /^msg_/.test(upstream) ? "claude:" : "";
    const cost = row.is_byok === false ? (row.total_cost ?? null) : null;
    return {
      id: "openrouter:" + hash(row.id),
      ...(key && { upstream: key + hash(upstream) }),
      provider: "OpenRouter",
      model: row.model,
      when: row.created_at,
      total,
      input: row.native_tokens_prompt,
      output: row.native_tokens_completion,
      cacheRead: row.native_tokens_cached,
      cacheWrite: null,
      reasoning: row.native_tokens_reasoning,
      session: row.session_id ? hash("openrouterFile:" + row.session_id) : "",
      cost,
      kind: cost === null ? ("unknown" as const) : ("billed" as const),
    };
  }
  if (format === "openai") {
    const r = openai.parse(raw),
      u = r.usage;
    const chat = r.object === "chat.completion",
      seconds = chat ? r.created : r.created_at;
    return {
      id: "openai:" + hash(r.id),
      provider: "OpenAI",
      model: r.model ?? "",
      when: seconds === undefined ? undefined : new Date(seconds * 1000).toISOString(),
      total: u.total_tokens,
      input: chat ? u.prompt_tokens : u.input_tokens,
      output: chat ? u.completion_tokens : u.output_tokens,
      cacheRead: (chat ? u.prompt_tokens_details : u.input_tokens_details)?.cached_tokens ?? null,
      cacheWrite: chat ? null : (u.input_tokens_details?.cache_write_tokens ?? null),
      reasoning: (chat ? u.completion_tokens_details : u.output_tokens_details)?.reasoning_tokens ?? null,
    };
  }
  if (format === "anthropic") {
    const r = anthropic.parse(raw),
      u = r.usage;
    const cacheRead = u.cache_read_input_tokens,
      cacheWrite = u.cache_creation_input_tokens;
    return {
      // The Claude Code reader uses this same namespace for overlapping messages.
      id: "claude:" + hash(r.id),
      provider: "Anthropic",
      model: r.model ?? "",
      when: undefined,
      input: u.input_tokens,
      output: u.output_tokens,
      cacheRead,
      cacheWrite,
      ...cacheCreation(u.cache_creation, cacheWrite),
      reasoning: null,
      total: u.input_tokens + u.output_tokens + (cacheRead ?? 0) + (cacheWrite ?? 0),
    };
  }
  const r = gemini.parse(raw),
    u = r.usageMetadata;
  return {
    id: "gemini:" + hash(r.responseId),
    provider: "Google Gemini",
    model: r.modelVersion ?? "",
    when: r.createTime,
    total: u.totalTokenCount,
    input: u.promptTokenCount,
    output: u.candidatesTokenCount,
    cacheRead: u.cachedContentTokenCount,
    cacheWrite: null,
    reasoning: u.thoughtsTokenCount,
  };
}
export function checkResponseTotals(format: Format, record: UsageRow) {
  const { at } = record;
  if (
    !at ||
    !Number.isSafeInteger(record.total) ||
    Date.parse(at) > Date.now() + 60000 ||
    Date.parse(at) < 0 ||
    [record.input, record.output, record.cacheRead, record.cacheWrite, record.reasoning].some(
      (n) => n !== null && n > record.total,
    )
  )
    throw Error();
  if (
    (format === "gemini" || format === "openai") &&
    ((record.input !== null && (record.cacheRead ?? 0) + (record.cacheWrite ?? 0) > record.input) ||
      (format === "openai" && record.output !== null && (record.reasoning ?? 0) > record.output) ||
      (format === "openai" &&
        record.input !== null &&
        record.output !== null &&
        record.input + record.output !== record.total) ||
      (record.input ?? (record.cacheRead ?? 0) + (record.cacheWrite ?? 0)) +
        (format === "gemini"
          ? (record.output ?? 0) + (record.reasoning ?? 0)
          : (record.output ?? record.reasoning ?? 0)) >
        record.total)
  )
    throw Error();

  if (
    [record.project, record.agent, record.model].some(
      (label) => credentialText(label) || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(label),
    )
  )
    throw Error();
}

// Read only known counters, identifiers, and explicit tags. Never serialize
// a full SDK object. The callback is only used for live, undated receipts.
export function responseReading(
  format: Format,
  response: unknown,
  fields: unknown,
  received?: () => string,
): UsageRow {
  const extra = tags.parse(fields);
  const { when, ...record } = decode(format, response);
  const at = when ?? extra.at ?? received?.();
  if (!at) throw Error();
  const row = usageRow.parse({
    ...record,
    at: new Date(at).toISOString(),
    agent: extra.agent ?? "",
    project: extra.project ?? "",
    session: extra.session ? hash(format + ":" + extra.session) : "session" in record ? record.session : "",
    calls: 1,
    tools: null,
    cost: "cost" in record ? record.cost : null,
    kind: "kind" in record ? record.kind : "unknown",
  });
  checkResponseTotals(format, row);
  return row;
}
