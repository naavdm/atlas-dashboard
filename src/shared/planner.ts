import { allowance } from "./allowance";
import { priceEdition, validEdition } from "./usage-prices";
import { designerSchema } from "./designer";
import { z } from "zod";
import { homeDeadlineSchema } from "./atlas-home";
import { colors, projectLimit } from "./projects";
import { repeatSchema, scheduled } from "./recurrence";

export const day = homeDeadlineSchema.shape.dueDate;
const id = z.string().uuid();
const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^\x00-\x1f\x7f]*$/);
const name = line(100).min(1);
const time = z.string().datetime();
const traits = { id, title: name, color: z.enum(colors) };
const amount = z.number().finite().min(0).max(1e12);
const project = line(48);
const goal = z
  .object({
    ...traits,
    description: z.string().max(2500),
    unit: line(24).min(1),
    weekly: amount.positive().nullable().optional(),
    target: amount.positive(),
    due: day.nullable(),
    archived: z.boolean(),
    source: z.enum([
      "manual",
      "tasks",
      "linked",
      "milestones",
      "habit",
      "focus",
      "project",
      "linkedTime",
      "subgoals",
    ]),
    start: day.nullable().optional(),
    project,
    routine: id.nullable(),
    parent: id.nullable(),
  })
  .strict()
  .refine(
    (g) =>
      g.source !== "subgoals" ||
      (g.target === 100 && g.unit === "%" && !g.weekly && !g.routine && !g.project),
  )
  .refine((g) => g.source !== "linkedTime" || (g.unit === "hours" && !g.project && !g.routine))
  .refine((g) => g.source !== "habit" || g.routine)
  .refine(
    (g) =>
      g.source !== "project" ||
      (!!g.project && g.unit === "%" && Number.isInteger(g.target) && g.target <= 100),
  )
  .refine(
    (g) =>
      !g.start ||
      (["habit", "tasks", "linked", "focus", "linkedTime"].includes(g.source) &&
        (!g.due || g.due >= g.start)),
  );
const routine = z
  .object({
    ...traits,
    start: day,
    schedule: repeatSchema,
    weeklyTarget: z.number().int().min(1).max(7).optional(),
    archived: z.boolean(),
    description: z.string().max(1500),
    time: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
      .nullable(),
  })
  .strict()
  .refine((r) => !r.weeklyTarget || (r.schedule.unit === "day" && r.schedule.every === 1));
const hhmm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const eventFields = { title: name, day, from: hhmm.nullable(), until: hhmm.nullable(), location: line(180) };
const timesValid = (e: { from: string | null; until: string | null }) =>
  !e.until || (!!e.from && e.from < e.until);
const occurrence = z.object(eventFields).strict().refine(timesValid);
const exceptions = z
  .array(z.object({ on: day, value: occurrence.nullable() }).strict())
  .max(366)
  .refine((a) => a.length === new Set(a.map((e) => e.on)).size);
const event = z
  .object({
    ...traits,
    ...eventFields,
    project,
    exceptions: exceptions.optional(),
    repeat: repeatSchema.nullable(),
    ends: day.nullable(),
  })
  .strict()
  .refine(
    (e) =>
      timesValid(e) &&
      (!e.ends || e.day <= e.ends) &&
      (!e.exceptions?.length ||
        (!!e.repeat &&
          e.exceptions.every((x) => (!e.ends || x.on <= e.ends) && scheduled(e.day, x.on, e.repeat)))),
  );
export type Occurrence = z.infer<typeof occurrence>;
const note = z
  .object({
    ...traits,
    body: z.string().max(30000),
    project,
    pinned: z.boolean(),
    decision: z.literal(true).optional(),
  })
  .strict();
export const safeLink = z
  .string()
  .max(1024)
  .refine((raw) => {
    try {
      const url = new URL(raw);
      return url.protocol === "https:" && !url.username && !url.password;
    } catch {
      return false;
    }
  });
const link = z.object({ ...traits, url: safeLink }).strict();
const timestamp = z.number().int().min(0).max(7_258_118_400_000);
export const timeBlocks = z
  .array(z.object({ from: timestamp, until: timestamp }).strict())
  .max(128)
  .refine((blocks) => blocks.every((b, i) => b.until > b.from && (!i || blocks[i - 1].until <= b.from)));
export type TimeBlock = z.infer<typeof timeBlocks>[number];
export const timeEntry = z
  .object({
    id,
    at: time,
    minutes: z.number().int().min(1).max(1440),
    project,
    title: line(120),
    kind: z.enum(["focus", "manual", "timer"]),
    category: line(48).optional(),
    taskId: id.optional(),
    routineId: id.optional(),
    goalId: id.optional(),
    blocks: timeBlocks.optional(),
    durationMs: z.number().int().min(1).max(86_400_000).optional(),
    imported: z.union([z.literal(true), z.literal("toggl"), z.literal("clockify")]).optional(),
  })
  .strict()
  .refine((entry) => {
    if (!entry.blocks)
      return (
        entry.durationMs === undefined || Math.max(1, Math.round(entry.durationMs / 60000)) === entry.minutes
      );
    if (entry.durationMs !== undefined) return false;
    const elapsed = entry.blocks.reduce((sum, b) => sum + b.until - b.from, 0);
    return elapsed > 0 && Math.max(1, Math.round(elapsed / 60000)) === entry.minutes;
  });
const count = z.number().int().min(0).max(1e14);
export const usageEntry = z
  .object({
    id,
    at: time,
    provider: name,
    model: line(96),
    agent: line(96),
    project,
    jobId: line(100).optional(),
    elapsed: z.number().int().nonnegative().max(31536000).optional(),
    session: line(128),
    input: count,
    output: count,
    cacheRead: count,
    cacheWrite: count,
    cacheWrite1h: count.optional(),
    reasoning: count,
    calls: count.optional(),
    tools: count.optional(),
    cost: amount.nullable(),
    kind: z.enum(["estimate", "billed", "subscription"]),
  })
  .strict()
  .refine(
    (r) =>
      (r.cacheWrite1h ?? 0) <= r.cacheWrite &&
      r.reasoning <= r.output &&
      (r.input + r.output + r.cacheRead + r.cacheWrite > 0 || r.cost !== null),
  );
const agent = z
  .object({
    ...traits,
    role: line(120),
    provider: line(100),
    model: line(100),
    project,
    description: z.string().max(2500),
    active: z.boolean(),
  })
  .strict();
const job = z
  .object({
    ...traits,
    schedule: line(140),
    project: project.optional(),
    agent: line(96),
    next: time.nullable(),
    description: z.string().max(1200),
    enabled: z.boolean(),
    history: z
      .array(
        z
          .object({
            at: time,
            result: z.enum(["success", "failed", "skipped"]),
            note: line(200),
            durationMs: z.number().int().nonnegative().optional(),
          })
          .strict(),
      )
      .max(250),
  })
  .strict();
const unitPrice = z.number().finite().min(0).max(1_000_000);
export const modelRate = z
  .object({
    id,
    source: z.enum([
      "local",
      "hermes",
      "agentFeed",
      "openai",
      "anthropic",
      "gemini",
      "claude",
      "cursor",
      "codex",
      "openrouterFile",
    ]),
    provider: name,
    model: name,
    from: day,
    input: unitPrice,
    output: unitPrice,
    cacheRead: unitPrice.nullable(),
    cacheWrite: unitPrice.nullable(),
    cacheWrite1h: unitPrice.nullable().optional(),
    catalog: z.literal(priceEdition).optional(),
    note: line(160).optional(),
  })
  .strict()
  .refine(validEdition);
export type Rate = z.infer<typeof modelRate>;
export const rateId = (r: Rate) => JSON.stringify([r.source, r.provider, r.model, r.from]);
export const usageRule = z
  .object({
    id,
    origin: id,
    label: line(64).min(1),
    field: z.enum(["job", "folder", "agent"]),
    match: line(100).min(1),
    project: project.min(1),
  })
  .strict();
export type UsageRule = z.infer<typeof usageRule>;
export const ruleId = (r: Pick<UsageRule, "origin" | "field" | "match">) =>
  JSON.stringify([r.origin, r.field, r.match]);
const assignment = z
  .object({
    id,
    source: line(40),
    origin: id.optional(),
    session: line(128).min(1),
    project,
    jobId: line(100).optional(),
  })
  .strict()
  .refine((v) => !!v.project || !!v.jobId);
const counter = z.object({ ...traits, unit: line(18), value: amount, target: amount.nullable() }).strict();
export const collections = [
  "goals",
  "routines",
  "notes",
  "links",
  "time",
  "usage",
  "counters",
  "events",
  "agents",
  "jobs",
  "assignments",
  "allowances",
  "widgets",
  "rates",
  "rules",
] as const;
const record = <T extends z.ZodType>(schema: T, max: number) =>
  z.array(z.object({ data: schema, created: time, modified: time }).strict()).max(max);
const point = z.object({ id, day, value: amount }).strict();
const check = z.object({ id, day, result: z.enum(["done", "skip"]) }).strict();
const audit = z
  .object({
    at: time,
    kind: z.enum([...collections, "check", "progress"]),
    action: z.enum(["created", "updated", "removed"]),
    requestId: id,
    hash: z.string().length(64),
    id,
    actor: z.literal("owner"),
  })
  .strict();
// These collections are independent arrays. The browser may validate their
// entries in batches, so share the exact whole-list bounds with that reader.
const plannerListLimits = {
  notes: 2000,
  events: 5000,
  time: 20000,
  usage: 20000,
  assignments: 10000,
  checks: 60000,
  progress: 50000,
  audit: 1500,
} as const;
export const plannerSchema = z
  .object({
    version: z.literal(1),
    revision: z.number().int().nonnegative(),
    goals: record(goal, 500),
    routines: record(routine, 300),
    notes: record(note, plannerListLimits.notes),
    events: record(event, plannerListLimits.events),
    links: record(link, 500),
    time: record(timeEntry, plannerListLimits.time),
    usage: record(usageEntry, plannerListLimits.usage),
    allowances: record(allowance, 24).default([]),
    counters: record(counter, 300),
    rates: record(modelRate, 500).default([]),
    rules: record(usageRule, 500).default([]),
    widgets: record(designerSchema, 4).default([]),
    agents: record(agent, 250).default([]),
    jobs: record(job, 250).default([]),
    assignments: record(assignment, plannerListLimits.assignments).default([]),
    checks: z.array(check).max(plannerListLimits.checks),
    progress: z.array(point).max(plannerListLimits.progress),
    audit: z.array(audit).max(plannerListLimits.audit),
  })
  .strict();
export type Planner = z.infer<typeof plannerSchema>;

// The GET reader can yield during a large local snapshot without publishing
// partial rows. Keep aggregate and cross-record refinements in the full parse
// (in particular, tasks need their global duplicate-ID check).
export function* readPlannerSnapshot(input: unknown): Generator<void, Planner, void> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return plannerSchema.parse(input);
  const shell: Record<string, unknown> = { ...input };
  type Key = keyof typeof plannerListLimits;
  const deferred: [Key, unknown[]][] = [];
  for (const key of Object.keys(plannerListLimits) as Key[]) {
    const rows = shell[key];
    if (!Array.isArray(rows) || rows.length < 512) continue;
    if (rows.length > plannerListLimits[key]) throw new Error("Planner collection exceeds its limit.");
    deferred.push([key, rows]);
    shell[key] = [];
  }
  const plan = plannerSchema.parse(shell);
  for (const [key, rows] of deferred) {
    const result: unknown[] = plan[key];
    const schema = plannerSchema.shape[key];
    for (let i = 0; i < rows.length; i += 512) {
      yield;
      result.push(...schema.parse(rows.slice(i, i + 512)));
    }
  }
  return plan;
}
export type Collection = (typeof collections)[number];
export type Item<K extends Collection> = Planner[K][number]["data"];
export type Goal = Item<"goals">;
export type Routine = Item<"routines">;
export function newPlanner(): Planner {
  return {
    version: 1,
    revision: 0,
    goals: [],
    routines: [],
    notes: [],
    events: [],
    links: [],
    time: [],
    usage: [],
    allowances: [],
    counters: [],
    agents: [],
    jobs: [],
    assignments: [],
    widgets: [],
    rates: [],
    rules: [],
    checks: [],
    progress: [],
    audit: [],
  };
}

const put = <K extends Collection, T extends z.ZodType>(kind: K, data: T) =>
  z.object({ action: z.literal(kind), data }).strict();
export const timeLinkLimit = 500;
const timeLinks = z.object({
  action: z.literal("timeLinks"),
  // The request digest also covers previous links, so undo can restore them exactly.
  entries: z.array(z.object({ id, taskId: id.optional() }).strict()).min(1).max(timeLinkLimit),
  taskRevision: z.number().int().nonnegative(),
  project,
  taskId: id.optional(),
  undo: z.literal(true).optional(),
}).strict();
export type TimeLinksChange = z.infer<typeof timeLinks>;
export const plannerChange = z.discriminatedUnion("action", [
  z.object({ action: z.literal("goals"), data: goal, projectId: id.optional() }).strict(),
  put("routines", routine),
  z.object({ action: z.literal("notes"), data: note, projectId: id.optional() }).strict(),
  put("links", link),
  put("events", event).extend({ projectId: id.optional() }),
  put("rules", usageRule),
  put("rates", modelRate),
  put("widgets", designerSchema).extend({ projectId: id.optional() }),
  put("agents", agent).extend({ projectId: id.optional() }),
  put("jobs", job).extend({ projectId: id.optional() }),
  // Null explicitly selects an older, name-only project. Omission retains
  // compatibility with manual links and saved automation-only edits.
  put("assignments", assignment).extend({ projectId: id.nullable().optional() }),
  z
    .object({
      action: z.literal("forgetAssignments"),
      id,
      source: line(40).min(1),
      origin: id.optional(),
      count: z.number().int().positive().max(plannerListLimits.assignments),
    })
    .strict(),
  z.object({ action: z.literal("usageImport"), id, entries: z.array(usageEntry).min(1).max(500) }).strict(),
  z
    .object({
      action: z.literal("timeImport"),
      id,
      // Optional for existing CSV clients and connected importers. An empty
      // list explicitly asserts that none of the labels matched a project.
      projectChecks: z
        .array(z.object({ name: project.min(1), id: id.optional(), archived: z.boolean() }).strict())
        .max(projectLimit)
        .optional(),
      entries: z
        .array(timeEntry.refine((r) => r.imported && r.kind === "manual"))
        .min(1)
        .max(500),
    })
    .strict(),
  z
    .object({
      action: z.literal("time"),
      data: timeEntry,
      projectId: id.optional(),
      createOnly: z.literal(true).optional(),
    })
    .strict(),
  timeLinks,
  put("usage", usageEntry).extend({ projectId: id.optional() }),
  put("allowances", allowance),
  put("counters", counter),
  z.object({ action: z.literal("remove"), collection: z.enum(collections), id }).strict(),
  z.object({ action: z.literal("check"), id, day, result: z.enum(["done", "skip"]).nullable() }).strict(),
  z.object({ action: z.literal("progress"), id, day, value: amount.nullable() }).strict(),
]);
export type PlannerChange = z.infer<typeof plannerChange>;
export const plannerCommand = z
  .object({
    change: plannerChange,
    expectedRevision: z.number().int().nonnegative(),
    requestId: id,
  })
  .strict();
export type PlannerCommand = z.infer<typeof plannerCommand>;
