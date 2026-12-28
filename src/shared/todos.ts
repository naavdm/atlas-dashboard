import { checkInRecords } from "./project-checkin";
import { z } from "zod";
import { credentialText } from "./credential-text";
import { todoistOrigin } from "./todoist-review";
import { reportSchema } from "./tracking";
import { historyItem, historyLimit } from "./progress-history";
import { projectsSchema } from "./projects";
import { releaseRecords } from "./project-releases";
import { homeDeadlineSchema, workZone } from "./atlas-home";
import { repeatSchema, type Repeat } from "./recurrence";

const text = (length: number) =>
  z
    .string()
    .trim()
    .max(length)
    .regex(/^[^\x00-\x1f\x7f]*$/);
const hhmm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const taskBlock = z
  .object({ day: homeDeadlineSchema.shape.dueDate, from: hhmm, until: hhmm })
  .strict()
  .refine((b) => b.from < b.until);
export type TaskBlock = z.infer<typeof taskBlock>;
const estimate = z.number().int().min(0).max(10080);
export const taskMeta = z
  .object({
    description: z.string().trim().max(5000).default(""),
    priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
    stage: z.enum(["queue", "doing", "waiting"]).default("queue"),
    planned: homeDeadlineSchema.shape.dueDate.nullable().optional(),
    block: taskBlock.nullable().optional(),
    tags: z.array(text(32).min(1)).max(12).default([]),
    minutes: estimate.default(0),
    time: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
      .nullable()
      .default(null),
    goal: z.string().uuid().nullable().default(null),
    depends: z.array(z.string().uuid()).max(24).default([]),
    checklist: z
      .array(z.object({ title: text(160).min(1), done: z.boolean() }).strict())
      .max(64)
      .default([]),
  })
  .strict();
export type TaskMeta = z.infer<typeof taskMeta>;
export const externalTask = z
  .object({
    kind: z.enum([
      "todoist",
      "microsoft",
      "google",
      "github",
      "linear",
      "clickup",
      "gitlab",
      "asana",
      "agentFeed",
      "trello",
      "jira",
      "notion",
      "bitbucket",
    ]),
    key: text(160).min(1),
  })
  .strict();
export const watchedFields = ["title", "dueDate", "priority", "time"] as const;
export type WatchedField = (typeof watchedFields)[number];
export const followSchema = z
  .object({
    sourceId: z.string().uuid(),
    fields: z
      .array(z.enum(watchedFields))
      .min(1)
      .max(watchedFields.length)
      .refine((a) => a.length === new Set(a).size && (!a.includes("time") || a.includes("dueDate"))),
  })
  .strict();
export type Follow = z.infer<typeof followSchema>;
const follow = { follow: followSchema.nullable().optional() };
const fields = {
  meta: taskMeta.optional(),
  title: text(160).min(1),
  project: text(48),
  dueDate: homeDeadlineSchema.shape.dueDate.nullable(),
  repeat: repeatSchema.nullable().optional(),
};
function validSchedule(task: { dueDate: string | null; repeat?: Repeat | null }) {
  if (!task.repeat) return true;
  if (!task.dueDate) return false;
  if (task.repeat.unit !== "month") return true;
  const [year, month, day] = task.dueDate.split("-").map(Number);
  return day === Math.min(task.repeat.day, new Date(Date.UTC(year, month, 0)).getUTCDate());
}
const id = z.string().uuid();
const revision = z.number().int().nonnegative();
export const todoLimit = 2000;
const task = z
  .object({
    id,
    ...fields,
    // Keep the first slot in meta.block for existing single-block clients.
    // Only the reviewed project scheduler can attach ownership or further slots.
    booking: z.strictObject({
      plan: id,
      at: z.string().datetime(),
      more: z.array(taskBlock).max(255),
    }).optional(),
    follow: followSchema.optional(),
    external: externalTask.optional(),
    todoistOrigin: todoistOrigin.optional(),
    reopenedAt: z.string().datetime().optional(),
    createdAt: z.string().datetime(),
    completedAt: z.string().datetime().nullable(),
  })
  .strict()
  .refine(
    (t) =>
      validSchedule(t) &&
      (!t.booking || (!!t.meta?.block && t.booking.more.every((block, i) => {
        const previous = i ? t.booking!.more[i - 1] : t.meta!.block!;
        return previous.day < block.day || (previous.day === block.day && previous.until <= block.from);
      }))) &&
      (!t.todoistOrigin || (!!t.external && t.external.kind === "todoist" && !t.repeat)) &&
      !(t.repeat && t.completedAt) &&
      (!t.follow || (t.external && !(t.repeat && t.follow.fields.includes("dueDate")))),
  );
const focusIds = z.array(id).max(3).refine((ids) => new Set(ids).size === ids.length);
// Do not retain deleted task titles, notes, or project names in a plan.
const originalDay = z.object({
  day: homeDeadlineSchema.shape.dueDate,
  savedAt: z.string().datetime(),
  tasks: z.array(z.object({
    id, minutes: estimate, reserved: homeDeadlineSchema.shape.dueDate.optional(),
  }).strict()).min(1).max(todoLimit).refine(rows => new Set(rows.map(t => t.id)).size === rows.length),
}).strict();
export type OriginalDay = z.infer<typeof originalDay>;
export const todosSchema = z.object({
  originalDays: z.array(originalDay).max(32).refine(days => new Set(days.map(d => d.day)).size === days.length).optional(),
  topThree: z.object({ day: homeDeadlineSchema.shape.dueDate, ids: focusIds }).strict().optional(),
  revision,
  projects: projectsSchema.optional(),
  releases: releaseRecords.optional(),
  checkIns: checkInRecords.optional(),
  reports: z.array(reportSchema).max(500).optional(),
  history: z.array(historyItem).max(historyLimit).optional(),
  items: z
    .array(task)
    .max(todoLimit)
    .refine((rows) => new Set(rows.map((t) => t.id)).size === rows.length),
});
const base = { id, expectedRevision: revision, requestId: id };
export const collectedTask = z
  .object({
    id,
    external: externalTask,
    follow: followSchema.optional(),
    title: fields.title,
    project: fields.project,
    dueDate: fields.dueDate,
    description: z.string().max(1300),
    priority: taskMeta.shape.priority,
    tags: taskMeta.shape.tags.optional(),
    time: taskMeta.shape.time.optional(),
    minutes: taskMeta.shape.minutes.optional(),
  })
  .strict();
export type CollectedTask = z.infer<typeof collectedTask>;
// A portable task is intentionally disconnected from the original workspace.
// Local record IDs and timestamps support safe, repeatable transfers.
export const portableTask = z
  .object({
    id,
    title: fields.title,
    project: fields.project,
    dueDate: fields.dueDate,
    repeat: repeatSchema.optional(),
    meta: taskMeta.omit({ depends: true, goal: true }).strict(),
    createdAt: z.string().datetime(),
    completedAt: z.string().datetime().nullable(),
  })
  .strict()
  .refine((t) => validSchedule(t) && (!t.meta.time || t.dueDate) && !(t.completedAt && t.repeat));
export type PortableTask = z.infer<typeof portableTask>;
// Connected picks are snapshot references, not trusted task writes. The store
// compares all visible fields against the current local source at commit.
export const daySource = z
  .object({
    sourceId: id,
    configRevision: id.optional(),
    external: externalTask,
    title: fields.title,
    project: fields.project,
    dueDate: fields.dueDate,
    priority: taskMeta.shape.priority,
    minutes: estimate,
    time: hhmm.nullable(),
  })
  .strict()
  .refine((item) => ![item.title, item.project, item.external.key].some(credentialText));
export type DaySource = z.infer<typeof daySource>;
export type DayPick = { id: string; expected: DaySource };
export const dayPickLimit = 25;

// Calendar approval travels with a single day-plan command. Only occupied
// minutes accompany it, never appointment names, locations or account IDs.
const wallMinute = z.number().int().min(0).max(1440);
const daySchedule = z
  .object({
    zone: z.string().min(1).max(80),
    refresh: z.enum(["auto", "manual", "slow"]),
    startHour: z.number().int().min(0).max(23),
    endHour: z.number().int().min(1).max(24),
    occupied: z.array(z.tuple([wallMinute, wallMinute])).max(1440),
    rows: z
      .array(z.object({ id, block: taskBlock, previous: taskBlock.optional() }).strict())
      .max(96)
      .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length),
  })
  .strict()
  .refine((s) => s.startHour < s.endHour);
export type DaySchedule = z.infer<typeof daySchedule>;
export const forecastBlockLimit = 256;
const scheduleOptions = z.strictObject({
  zone: workZone,
  startHour: daySchedule.shape.startHour,
  endHour: daySchedule.shape.endHour,
  refresh: daySchedule.shape.refresh,
  start: homeDeadlineSchema.shape.dueDate,
  weekends: z.boolean(),
  limit: z.number().int().min(1).max(1440),
  buffer: z.number().int().min(0).max(1440),
  pace: z.boolean(),
  remaining: z.array(z.tuple([id, estimate.min(1)])).max(todoLimit),
  dates: z.array(z.tuple([z.number().int().nonnegative(), homeDeadlineSchema.shape.dueDate])).max(200),
  milestone: z.number().int().nonnegative().nullable(),
}).refine((s) => s.startHour < s.endHour);
export type ScheduleOptions = z.infer<typeof scheduleOptions>;
export const todoCommand = z
  .discriminatedUnion("action", [
    z.strictObject({
      action: z.literal("bookForecast"),
      requestId: id,
      expectedRevision: revision,
      project: fields.project.min(1),
      options: scheduleOptions,
      blocks: z.array(z.strictObject({ id, block: taskBlock })).min(1).max(forecastBlockLimit),
    }),
    z.strictObject({
      action: z.literal("undoForecast"),
      requestId: id,
      expectedRevision: revision,
      project: fields.project.min(1),
      plan: id,
    }),
    z.object({
      action: z.literal("topThree"),
      day: homeDeadlineSchema.shape.dueDate,
      timeZone: workZone,
      ids: focusIds,
      expectedRevision: revision,
      requestId: id,
    }).strict(),
    z
      .object({
        action: z.literal("planDay"),
        // Only a confirmed Plan my day save sets this. Carry-forward uses
        // the same command without locking in tomorrow’s estimates.
        originalZone: workZone.optional(),
        expectedRevision: revision,
        requestId: id,
        day: homeDeadlineSchema.shape.dueDate,
        project: fields.project,
        projectId: id.optional(),
        createProject: z.boolean(),
        target: fields.dueDate,
        priority: taskMeta.shape.priority,
        tasks: z
          .array(
            z
              .object({
                title: fields.title,
                dueDate: fields.dueDate,
                planned: z.boolean(),
                minutes: estimate.optional(),
                block: taskBlock.optional(),
              })
              .strict(),
          )
          .max(12),
        fromTools: z
          .array(z.object({ id, expected: daySource }).strict())
          .min(1)
          .max(dayPickLimit)
          .refine(
            (picks) =>
              new Set(picks.map((p) => p.id)).size === picks.length &&
              new Set(picks.map((p) => p.expected.external.key)).size === picks.length,
          )
          .optional(),
        schedule: daySchedule.optional(),
        selected: z
          .array(id)
          .max(500)
          .refine((ids) => new Set(ids).size === ids.length),
      })
      .strict(),
    z
      .object({
        expectedRevision: revision,
        requestId: id,
        action: z.literal("transfer"),
        items: z.array(portableTask).min(1).max(todoLimit),
      })
      .strict(),
    z
      .object({
        ...base,
        action: z.literal("create"),
        external: externalTask.optional(),
        ...follow,
        ...fields,
      })
      .strict(),
    z
      .object({
        ...base,
        action: z.literal("edit"),
        ...follow,
        ...fields,
        relink: z
          .object({ sourceId: id, key: text(160).min(1), updated: z.number().int().positive() })
          .strict()
          .optional(),
      })
      .strict(),
    z
      .object({
        ...base,
        action: z.literal("complete"),
        done: z.boolean(),
        proof: z.object({ sourceId: id, at: z.string().datetime() }).strict().optional(),
        timeZone: workZone.optional(),
      })
      .strict(),
    z
      .object({
        expectedRevision: revision,
        requestId: id,
        action: z.literal("collect"),
        items: z.array(collectedTask).min(1).max(100),
      })
      .strict(),
    z
      .object({
        expectedRevision: revision,
        requestId: id,
        action: z.literal("batch"),
        ids: z
          .array(id)
          .min(1)
          .max(500)
          .refine((a) => a.length === new Set(a).size),
        patch: z.union([
          z.object({ planned: homeDeadlineSchema.shape.dueDate.nullable() }).strict(),
          taskMeta.pick({ priority: true }),
          taskMeta.pick({ stage: true }),
          z.object({ project: text(48) }).strict(),
          // Only the tasks whose membership changed during review. Both
          // revisions must still match and the request ID deduplicates retries.
          z.object({ toggleGoal: id, expectedPlanner: revision }).strict(),
        ]),
      })
      .strict(),
    z.object({ ...base, action: z.literal("remove") }).strict(),
  ])
  .refine(
    (cmd) =>
      cmd.action !== "planDay" ||
      ((!!cmd.originalZone || cmd.tasks.length > 0 || !!cmd.fromTools || cmd.selected.length > 0 || !!cmd.schedule?.rows.length) &&
        (!cmd.projectId ||
          (!cmd.createProject && !!cmd.project && (cmd.tasks.length > 0 || !!cmd.fromTools))) &&
        !!cmd.schedule === (!!cmd.schedule?.rows.length || cmd.tasks.some((row) => row.block)) &&
        cmd.tasks.every((row) => !row.block || (row.planned && row.block.day === cmd.day)) &&
        (!cmd.schedule || cmd.schedule.rows.every((row) => row.block.day === cmd.day)) &&
        (cmd.createProject ? !!cmd.project && (cmd.tasks.length > 0 || !!cmd.fromTools) : !cmd.target)),
  )
  .refine((cmd) => !("dueDate" in cmd) || validSchedule(cmd));
export type Todo = z.infer<typeof task>;
export type Todos = z.infer<typeof todosSchema>;
export type TodoCommand = z.infer<typeof todoCommand>;

export const projectNames = (data: Todos) =>
  Array.from(
    new Set(
      [...(data.projects ?? []).map((p) => p.name), ...data.items.map((t) => t.project)].filter(Boolean),
    ),
  ).sort((a, b) => a.localeCompare(b));
export type BookForecastCommand = Extract<TodoCommand, { action: "bookForecast" }>;
export type DayPlanCommand = Extract<TodoCommand, { action: "planDay" }>;
