// An assistant can describe a setup, never acquire capabilities. This schema is
// used by the local review UI, the owner API and the stateless MCP tool.
import { z } from "zod";
import { dayPickLimit, daySource } from "./todos";
import { setupProjectLink } from "./setup-project";
import { credentialText } from "./credential-text";
import { homeDeadlineSchema } from "./atlas-home";
import { homeColumns, homeWidgetIds } from "./atlas-home-preferences";
import { providers } from "./connections";
import { builderSlots, widgetGuide } from "./setup-needs";

export const aims = ["plan", "build", "focus", "usage", "habits", "personal", "system"] as const;
export const screens = ["desk", "mobile", "display"] as const;
export const trackingModes = ["manual", "connected", "both"] as const;
const date = homeDeadlineSchema.shape.dueDate;
const unique = (values: unknown[]) => new Set(values).size === values.length;
const label = (size: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(size)
    .regex(/^[^\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069<>]+$/u)
    .refine((value) => !credentialText(value))
    // Ordinary titles only. Treat imported text as inert, including in error paths.
    .refine(
      (value) =>
        !/(?:[a-z][a-z\d+.-]*:\/\/|(?:^|\s)(?:~?\/|[a-z]:\\|\\\\|Bearer\s|sk-[a-z\d_-]{12}|gh[pousr]_|github_pat_|eyJ[\w-]*\.|-----BEGIN )|\b(?:api[_ -]?key|password|token|secret)\s*[:=])/i.test(
          value,
        ),
    );
export const setupTaskTitle = label(160);
export const planBytes = 24576;
// The existing 24 KB assistant proposal limit is independent of the
// per-task owner review fields and the optional project identity.
export const setupRequestBytes = planBytes + 2048 * (dayPickLimit + 1);
export const setupChecklistLimit = 64;
export const setupEstimateLimit = 10080;
const setupTask = z
  .object({
    title: setupTaskTitle,
    today: z.boolean().optional(),
    planned: date.optional(),
    due: date.optional(),
    minutes: z.int().min(1).max(setupEstimateLimit).optional(),
    checklist: z
      .array(setupTaskTitle)
      .min(1)
      .max(setupChecklistLimit)
      .refine((rows) => unique(rows.map((s) => s.toLowerCase())))
      .optional(),
    priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  })
  .strict()
  .refine((task) => !(task.today && task.planned), { path: ["planned"] });
export const setupContent = z
  .object({
    project: z
      .object({ name: label(48), target: date.optional() })
      .strict()
      .optional(),
    tasks: z
      .array(setupTask)
      .min(1)
      .max(25)
      .refine((items) => unique(items.map((t) => t.title.toLowerCase())))
      .optional(),
    routine: z
      .object({
        title: label(100),
        days: z.enum(["daily", "weekdays", "weekends"]),
        time: z
          .string()
          .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
          .optional(),
      })
      .strict()
      .optional(),
    goal: z
      .object({
        title: label(100),
        source: z.enum(["tasks", "project", "routine", "focus", "manual"]),
        target: z.int().min(1).max(1000000),
        due: date.optional(),
      })
      .strict()
      .optional(),
    automation: z
      .object({ title: label(100), schedule: label(140) })
      .strict()
      .optional(),
  })
  .strict()
  .refine((c) => new TextEncoder().encode(JSON.stringify(c)).length <= planBytes)
  .refine((c) => c.goal?.source !== "project" || (!!c.project && c.goal.target <= 100))
  .refine((c) => c.goal?.source !== "routine" || !!c.routine)
  .refine((c) => c.goal?.source !== "tasks" || (!!c.tasks && c.goal.target <= c.tasks.length));

export const widgetSuggestion = z
  .object({
    id: z.enum(homeWidgetIds),
    lane: z.enum(homeColumns),
    size: z.enum(["small", "medium", "large"]),
  })
  .strict();
const uniqueWidgets = (list: { id: string }[]) => unique(list.map((w) => w.id));
export const setupPlan = z
  .object({
    version: z.literal(1),
    aims: z.array(z.enum(aims)).min(1).max(aims.length).refine(unique),
    screen: z.enum(screens).optional(),
    tracking: z.enum(trackingModes).optional(),
    tools: z.array(z.enum(providersKeys())).max(12).refine(unique).optional(),
    widgets: z.array(widgetSuggestion).max(16).refine(uniqueWidgets).optional(),
    create: setupContent.optional(),
  })
  .strict();
// Keep legacy v1 imports readable, including Builder slots which are always
// held out of the layout. Never offer these slots for new assistant proposals.
const suggestedIds = widgetSuggestion.shape.id.exclude(builderSlots);
const suggestedWidget = widgetSuggestion.extend({ id: suggestedIds });
export const setupClientPlan = setupPlan
  .extend({
    widgets: z.array(suggestedWidget).max(16).refine(uniqueWidgets).optional(),
  })
  .refine((plan) => plan.tracking !== "manual" || !plan.tools?.length, { path: ["tracking"] });
function providersKeys() {
  return Object.keys(providers) as [keyof typeof providers, ...(keyof typeof providers)[]];
}
export type SetupPlan = z.infer<typeof setupPlan>;
export type SetupContent = z.infer<typeof setupContent>;
// Selected directly by the owner after a tool is connected. Never allow
// references, permissions or source fields in the assistant protocol.
export const setupWork = z
  .array(daySource)
  .min(1)
  .max(dayPickLimit)
  .refine((rows) => unique(rows.map((row) => row.external.key)));
export const applySetupCommand = z
  .object({
    requestId: z.string().uuid(),
    expectedTasks: z.int().nonnegative(),
    expectedPlanner: z.int().nonnegative(),
    // The local reviewer alone can bind records to an existing project.
    // The MCP and assistant schemas deliberately omit this field.
    projectId: z.string().uuid().optional(),
    projectLink: setupProjectLink.optional(),
    fromTools: setupWork.optional(),
    today: date,
    create: setupContent,
  })
  .strict()
  .refine(
    ({ projectId, projectLink, create, fromTools }) =>
      (!!fromTools || Object.values(create).some(Boolean)) &&
      (!projectLink || !!create.project) &&
      (!projectId ||
        (!create.project && (!!create.tasks?.length || !!fromTools || create.goal?.source === "focus"))),
  );
export type ApplySetupCommand = z.infer<typeof applySetupCommand>;
// Pretty-print when possible. A valid saved plan must not become
// too large to reopen just because its JSON indentation changed.
export function proposalText(plan: SetupPlan) {
  const pretty = JSON.stringify(plan, null, 2);
  return new TextEncoder().encode(pretty).length <= planBytes ? pretty : JSON.stringify(plan);
}
export function parseProposal(raw: string): SetupPlan {
  if (new TextEncoder().encode(raw).length > planBytes) throw new Error("Keep the proposal under 24 KB.");
  let data;
  try {
    data = JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i, "$1"));
  } catch {
    throw new Error("Paste just the JSON object. Remove any introduction or closing text.");
  }
  const result = setupPlan.safeParse(data);
  if (!result.success) throw new Error(setupIssue(result.error.issues[0]));
  return result.data;
}

// Share specific repair advice with the local reviewer and the MCP client.
// Never include a field value, an unexpected key, or a Zod diagnostic in text.
export function setupIssue(first: { path: PropertyKey[]; code: string }) {
  const part = first.path
    .filter((key) => typeof key === "number" || (typeof key === "string" && /^[a-zA-Z]{1,14}$/.test(key)))
    .join(".");
  const field = "Check " + (part || "the version 1 format") + ". ";
  if (first.code === "unrecognized_keys") return field + "Remove fields outside the setup format.";
  if (part.endsWith(".planned")) return field + "Use a planned date or today, never both.";
  if (part.endsWith(".minutes")) return field + "An estimate is 1 to 10080 whole minutes.";
  if (part.includes(".checklist"))
    return field + "Use 1 to 64 different subtask titles with no links, paths or private keys.";
  if (part === "create.goal.target")
    return field + "Use a whole number from 1 to 1000000. A project goal is at most 100 percent.";
  if (part === "tracking" && first.code === "custom")
    return field + "Omit tools for manual tracking, or choose both to suggest tools for review.";
  if (part === "create" && first.code === "custom")
    return (
      field +
      "A linked goal needs its project, routine or tasks in this plan. Keep its target within 100 percent or the number of tasks."
    );
  if (part.startsWith("tools"))
    return (
      field +
      "Use up to 12 unique integration IDs exactly as written, such as codex or openai. For wearables use the personal aim."
    );
  if (part.startsWith("widgets"))
    return (
      field +
      "Use up to 16 unique widget IDs from the guide. Each needs lane (left, center or right) and size (small, medium or large)."
    );
  return (
    field +
    (part.startsWith("create")
      ? "Check dates, titles and goal links. Use plain text without credentials, links or paths."
      : "Use only the choices in the setup prompt, without duplicates.")
  );
}

// Only enumerated choices can enter the prompt. No live workspace, health,
// billing or provider information is serialized.
export function setupPrompt(personal?: Pick<SetupPlan, "aims" | "tracking" | "screen">) {
  const choices = personal
    ? setupPlan.pick({ aims: true, tracking: true, screen: true }).safeParse(personal)
    : null;
  return [
    "Help me set up my local Atlas Dashboard. Ask what I work on, where I view it and what I use. Offer a manual path. Ask before proposing actual records. Do not invent data, run commands, read files, request credentials, contact services or change anything. Never include personal secrets, paths or URLs.",
    ...(choices?.success ? ["My initial preferences are " + JSON.stringify(choices.data) + "."] : []),
    "Return ONE plain JSON object under 24 KB for me to review in Atlas. No markdown or extra fields. Use version 1. Required fields are version (number 1) and aims (one or more unique choices from " +
      aims.join(", ") +
      ").",
    "Optional screen = desk, display (second monitor or TV), or mobile. This guides the layout only. Optional tracking = manual, connected or both. For manual tracking omit tools. Otherwise suggest up to 12 unique integration IDs as tools. I select and authorize each separately. Supported IDs are " +
      Object.entries(providers)
        .map(([id, name]) => id + " (" + name + ")")
        .join(", ") +
      ".",
    "For wearables use the personal aim. I choose any tracker privately in Atlas. Omit device names, health readings and tool IDs for wearables.",
    "Match these IDs to the data I have. codex and claude read local sessions. openai, anthropic and openrouterFile read local API usage files. openrouter checks a key, not individual requests. Usage, subscription allowance and actual charges are separate. Do not promise billing or subscription information. I can import external tasks myself once connected.",
    'Optional widgets = array of up to 16 unique {"id":string,"lane":"left"|"center"|"right","size":"small"|"medium"|"large"}. Prefer omitting this field for Atlas suggestions. Otherwise include the full intended layout, including local widgets. Atlas uses the requested widgets that are ready, or its own suggestions if none are ready. The custom widget is a local workday clock. IDs are ' +
      suggestedIds.options.join(", ") +
      ".",
    "Check requirements before proposing these widgets. Include required tool IDs in tools. Never say a source is connected or a widget is ready. I check locally in Atlas.\n" +
      widgetGuide(suggestedIds.options),
    "Optional create = object with only the following optional fields. Use short plain titles and real dates (YYYY-MM-DD, 2000 to 2199). Omit absent fields and never send null.",
    'project = {"name":string (1-48 chars),"target":optional date}. Use a new project only. tasks = 1 to 25 unique {"title":string (1-160 chars),"today":optional boolean,"planned":optional date,"due":optional date,"minutes":optional estimate in whole minutes (1-10080),"checklist":optional array of 1-64 unique plain subtask titles (up to 160 chars each),"priority":"low"|"normal"|"high"|"urgent"}. Tasks go in the new project or Inbox. To add tasks to an existing project omit project so I can choose it privately in Atlas. Never include a project ID. Only supply estimates, subtasks and dates I provided. To plan work use today=true or planned for a specific date, never both. A due date is a separate deadline. Subtasks are new and unchecked.',
    'routine = {"title":string,"days":"daily"|"weekdays"|"weekends","time":optional "HH:MM"}. goal = {"title":string,"source":"tasks"|"project"|"routine"|"focus"|"manual","target":whole number 1-1000000,"due":optional date}. Use linked tasks (up to supplied task count), new project (up to 100 percent), new routine (check-ins), logged minutes (focus includes manual entries and timers) or manual units. Supply the related record. automation = {"title":string,"schedule":string (1-140 chars)} for an inactive local run tracker only. Never creates or runs a job. Keep all other titles within 100 chars.',
    'Minimal valid reply is {"version":1,"aims":["plan"]}. If the read-only Atlas setup MCP tools are available, validate your proposal before returning it.',
  ].join("\n\n");
}
