import { z } from "zod";
import { credentialText } from "./credential-text";
import { currencies } from "./currency";

// Organization cost reports are independent snapshots. They are never usage
// rows and never pass through per-session totals, rates or currency conversion.
export const day = 86_400_000;
export const fileLimit = 3 * 1024 * 1024;
export const rowLimit = 5000;
export const costSources = {
  openai: "OpenAI Costs",
  analytics: "Anthropic Analytics",
  console: "Anthropic Console",
};
export type CostSource = keyof typeof costSources;
export const provider = (s: CostSource) => (s === "openai" ? "OpenAI" : "Anthropic");
export const dimensions = {
  period: "Time period",
  category: "Billing category",
  model: "Billed model",
  family: "Billing family",
  product: "Product",
  token: "Token type",
  group: "Provider group",
  tier: "Service tier",
  region: "Inference region",
  speed: "Speed",
  context: "Context window",
  window: "Completion window",
} as const;
export type CostDimension = keyof typeof dimensions;

export class CostError extends Error {}
export function stop(message: string): never {
  throw new CostError(message);
}

// Preserve fractional cents, including very small API costs, and negative
// adjustments. An integer scale makes sums exact regardless of row ordering.
const scale = 24;
const unit = 10n ** BigInt(scale);
export function units(value: string, cents = false) {
  const match = /^(-?)(0|[1-9]\d{0,14})(?:\.(\d{1,40}))?(?:[eE]([+-]?\d{1,3}))?$/.exec(value);
  if (!match) stop("Check the amount on every line. Costs must be decimal numbers.");
  const digits = BigInt(match[1] + match[2] + (match[3] ?? ""));
  const places = scale + Number(match[4] ?? 0) - (match[3]?.length ?? 0) - (cents ? 2 : 0);
  const factor = 10n ** BigInt(Math.abs(places));
  if (places < 0 && digits % factor !== 0n) stop("This amount is too precise to import without rounding.");
  const amount = places < 0 ? digits / factor : digits * factor;
  const limit = unit * 1_000_000_000_000_000n;
  if (amount <= -limit || amount >= limit) stop("A reported amount is outside the supported range.");
  return amount;
}
export function decimal(value: bigint) {
  const abs = value < 0n ? -value : value;
  const frac = (abs % unit).toString().padStart(scale, "0").replace(/0+$/, "");
  return (value < 0n ? "-" : "") + (abs / unit).toString() + (frac ? "." + frac : "");
}
export function money(value: bigint, currency: string) {
  const [whole, fraction = ""] = decimal(value).split(".");
  const min = ["JPY", "KRW"].includes(currency) ? 0 : 2;
  const suffix = fraction.padEnd(min, "0");
  return currency + " " + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (suffix ? "." + suffix : "");
}
const label = z
  .string()
  .min(1)
  .max(170)
  .regex(/^[A-Za-z0-9][A-Za-z0-9 _.,/+()&:·%\[\]-]*$/)
  .refine((v) => !credentialText(v) && !/[:][/][/]|(?:^|\W)(?:proj_|wrkspc_|apikey_|org_|user_)/i.test(v));
const line = z
  .object({
    amount: z.string().regex(/^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,24})?$/),
    category: label.optional(),
    model: label.optional(),
    family: label.optional(),
    unassigned: z.literal(true).optional(),
    token: label.optional(),
    product: label.optional(),
    tier: label.optional(),
    region: label.optional(),
    speed: label.optional(),
    context: label.optional(),
    window: label.optional(),
    group: z
      .string()
      .regex(/^[0-9a-f]{12}$/)
      .optional(),
  })
  .strict();
const instant = z
  .number()
  .int()
  .min(Date.UTC(2015, 0, 1))
  .max(Date.UTC(2200, 0, 1));
const bucket = z
  .object({
    from: instant,
    to: instant,
    lines: z.array(line).max(rowLimit),
  })
  .strict();
const summary = z
  .object({
    format: z.literal("atlas.costs"),
    version: z.literal(1),
    source: z.enum(["openai", "analytics", "console"]),
    currency: z.enum(currencies),
    readAt: instant,
    refreshed: instant.nullable(),
    periods: z.array(bucket).min(1).max(2000),
  })
  .strict();
export type CostReport = z.infer<typeof summary>;
export type CostPeriod = z.infer<typeof bucket>;
export type CostLine = z.infer<typeof line>;
const signature = ({ amount: _amount, unassigned: _unassigned, ...group }: CostLine) => JSON.stringify(group);

// Portable summaries, cached reports and newly read provider files go through
// the same checks. Unknown fields never reach UI, exports or device storage.
export function checkReport(raw: unknown, now = Date.now()): CostReport {
  const parsed = summary.safeParse(raw);
  if (!parsed.success)
    stop("Check the report format, currency and group labels. Choose a supported cost JSON file.");
  const r = parsed.data;
  if (r.readAt > now + 60_000 || (r.refreshed ?? 0) > r.readAt + 60_000)
    stop("A report time is in the future. Check the file and your device clock.");
  if (r.source !== "openai" && r.currency !== "USD") stop("Anthropic cost reports must use USD.");
  if ((r.source === "analytics") !== (r.refreshed !== null))
    stop("The report is missing its provider refresh time or has an unsupported format.");
  let count = 0,
    end = 0;
  r.periods.sort((a, b) => a.from - b.from);
  for (const p of r.periods) {
    if (
      p.from >= p.to ||
      p.from > r.readAt + 60_000 ||
      p.to - p.from > (r.source === "analytics" ? 31 : 1) * day
    )
      stop("Check the report dates. Use completed daily periods in UTC.");
    if (end > p.from) stop("This file repeats or overlaps time periods. Export a single report again.");
    end = p.to;
    if ((count += p.lines.length) > rowLimit) stop("Choose a shorter report with at most 5,000 cost lines.");
    const groups = new Map<string, CostLine>();
    for (const part of p.lines) {
      const key = signature(part);
      if (part.unassigned && key !== "{}") stop("Check the labels on the unassigned cost line.");
      if (groups.has(key))
        stop("Several lines cover the same period and group. Request fewer grouping fields.");
      groups.set(key, part);
    }
    if (groups.size > 1 && groups.has("{}") && !groups.get("{}")?.unassigned)
      stop("This period mixes a total and grouped lines. Request the same period without grouping.");
    // Keep comparisons deterministic across locales and provider sort orders.
    p.lines = [...groups.keys()].sort().map((key) => groups.get(key)!);
  }
  if (!count)
    stop("This export contains no reported costs. Check the dates and filters, then try another file.");
  if (end - r.periods[0].from > (r.source === "openai" ? 180 : 31) * day)
    stop("Choose a shorter date range for this provider.");
  if (new TextEncoder().encode(JSON.stringify(r)).length > fileLimit) stop("Choose a smaller report.");
  return r;
}
export const bounds = (r: CostReport) => ({ from: r.periods[0].from, to: r.periods.at(-1)!.to });
export function facts(r: CostReport) {
  const { from, to } = bounds(r);
  const empty = r.periods.filter((p) => !p.lines.length).length;
  return {
    from,
    to,
    empty,
    gap: r.periods.some((p, i) => !!i && p.from !== r.periods[i - 1].to),
    partial: to > (r.refreshed ?? r.readAt),
    split: r.periods.some((p) => p.from % day !== 0 || p.to % day !== 0),
    lines: r.periods.reduce((n, p) => n + p.lines.length, 0),
    total: r.periods.reduce((n, p) => p.lines.reduce((a, l) => a + units(l.amount), n), 0n),
  };
}
export function breakDown(r: CostReport, by: CostDimension, period?: number) {
  const result = new Map<string, bigint | null>();
  for (const p of r.periods) {
    if (period !== undefined && p.from !== period) continue;
    if (by === "period" && !p.lines.length) result.set(String(p.from), null);
    for (const l of p.lines) {
      const key = by === "period" ? String(p.from) : (l[by] ?? "Unspecified");
      result.set(key, (result.get(key) ?? 0n) + units(l.amount));
    }
  }
  const rows = [...result.entries()];
  return by === "period"
    ? rows.reverse()
    : rows.sort((a, b) => (a[1] === b[1] ? a[0].localeCompare(b[0]) : a[1]! > b[1]! ? -1 : 1));
}
export type SavedCost = { id: string; savedAt: number; report: CostReport };
export function compareCost(existing: SavedCost[], incoming: CostReport) {
  const { from, to } = bounds(incoming);
  for (const entry of existing) {
    const saved = entry.report;
    if (provider(incoming.source) !== provider(saved.source)) continue;
    const previous = bounds(saved);
    if (from >= previous.to || to <= previous.from) continue;
    if (
      from !== previous.from ||
      to !== previous.to ||
      incoming.currency !== saved.currency ||
      incoming.source !== saved.source
    )
      return { state: "overlap", entry } as const;
    if ((incoming.refreshed ?? incoming.readAt) < (saved.refreshed ?? saved.readAt))
      return { state: "older", entry } as const;
    if (
      JSON.stringify(saved.periods) === JSON.stringify(incoming.periods) &&
      incoming.refreshed === saved.refreshed &&
      facts(saved).partial === facts(incoming).partial
    )
      return { state: "duplicate", entry } as const;
    return { state: "replace", entry } as const;
  }
  return { state: "new" } as const;
}
