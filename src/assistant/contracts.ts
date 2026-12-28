import { taskSearch } from "./project-tasks";
import { copyProjects } from "../shared/tracker-copy";
import { screenshotRequest, screenshotSlot, type FolderInfo } from "./screenshot-contract";
import { meter, type Allowance } from "./allowance";
import {
  reference,
  type Reference,
  type ListCheck,
  saveReferences,
  trackReferences,
  dropReference,
  watchReferences,
  watchList,
  stopList,
  checkList,
  reviewReference,
  stopMatching,
} from "./references";
import { archiveInfo, reviewedCall } from "./archive";
import { series } from "./readings";
import { browserJob, browserChat, offer, type BrowserRead } from "./browser-types";
import { agentSelection } from "./agent-check";
import { z } from "zod";
import { focusRequests } from "../shared/project-focus";
import { homeDeadlineSchema } from "../shared/atlas-home";
import { continuation } from "./conversations";
import { voiceMemory } from "./memory";
import type { Brief } from "./context";
import { credentialText } from "../shared/credential-text";

const id = z.uuid();
const label = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((t) => !credentialText(t) && !/<(?:think|analysis|reasoning)\b/i.test(t));
// The original private call-history format. Only validated dialogue becomes a candidate note.
// Never request a cursor, follow a URL or transfer operational state from an import.
export function legacyNotes(raw: unknown) {
  const page = z
    .object({
      source: z.literal("private-atlas-call-history"),
      historicalDialogueOnly: z.literal(true),
      call: z.object({
        id,
        startedAt: z.iso.datetime({ offset: true }),
        coverage: z.enum(["saved_from_start", "partial", "legacy_tail"]),
      }),
      lines: z
        .array(
          z.object({
            role: z.enum(["user", "assistant"]),
            delta: label(3000),
            startMs: z.number().nonnegative().max(86400000),
          }),
        )
        .min(1)
        .max(500),
    })
    .safeParse(raw);
  if (!page.success)
    throw Error("Choose an Atlas call history page with dialogue only and remove any sensitive entries.");
  const { call, lines } = page.data;
  return lines.flatMap((l) => {
    const stamp = new Date(Date.parse(call.startedAt) + l.startMs).toISOString();
    const prefix = stamp + " · " + (l.role === "user" ? "You" : "Atlas") + " · imported excerpt · ";
    const chunks: string[] = [];
    for (let i = 0; i < l.delta.length; i += 1800) chunks.push(prefix + l.delta.slice(i, i + 1800));
    return chunks;
  });
}
const key = z.string().max(64);
const point = z.number().min(0).max(100);
const marker = z.strictObject({ x: point, y: point, label: label(120) });
const passage = z.strictObject({ start: z.int().min(0).max(23999), end: z.int().min(1).max(24000) })
  .refine(({ start, end }) => end > start && end - start <= 512).nullable().optional();
export const frame = z.strictObject({
  passage,
  comparePassage: passage,
  asset: id,
  compare: id.optional(),
  step: z.int().min(1).max(32).optional(),
  zoom: z.number().min(1).max(5),
  x: point,
  y: point,
  marks: z.array(marker).max(12),
});
export type Frame = z.infer<typeof frame>;
export const visual = z
  .strictObject({
    id,
    project: key,
    title: label(100),
    at: z.number(),
    kind: z.enum(["image", "document", "plan", "concept", "progress"]),
    series: series.optional(),
    content: z.string().max(24000),
    steps: z.array(z.strictObject({ title: z.string().max(240), done: z.boolean() })).max(32),
  })
  .refine((v) => (v.kind === "progress" ? !!v.series && !v.content && !v.steps.length : !v.series));
export type Visual = z.infer<typeof visual>;
export const visualCount = (v: Visual) => v.series?.points.length ?? v.steps.length;
export const line = z
  .strictObject({
    id,
    project: key,
    at: z.number(),
    kind: z.enum(["user", "atlas", "decision", "note", "visual", "import"]),
    text: z.string().max(6000),
    frame: frame.optional(),
    call: id.optional(),
    originCall: id.optional(),
    archive: archiveInfo.optional(),
  })
  .refine(
    (l) =>
      !l.archive ||
      (l.kind === "import" && !l.call && !l.originCall && !l.frame && l.archive.line < l.archive.total),
  );
export type Line = z.infer<typeof line>;
const job = z.strictObject({
  previous: id.optional(),
  stopRequestedAt: z.int().nonnegative().optional(),
  browser: browserJob.optional(),
  id,
  project: key,
  name: label(80),
  agent: label(80),
  digest: z.string(),
  prompt: label(4000),
  at: z.number(),
  status: z.enum([
    "draft",
    "paused",
    "discarded",
    "untracked",
    "sending",
    "blocked",
    "uncertain",
    "queued",
    "running",
    "waiting_for_approval",
    "stopping",
    "completed",
    "cancelled",
    "failed",
    "rejected",
    "stopped",
  ]),
  codex: z
    .strictObject({
      thread: id,
      title: label(200),
      base: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
      queueId: id.optional(),
      turn: z
        .string()
        .regex(/^[a-zA-Z0-9_-]{1,128}$/)
        .optional(),
      ordinal: z.int().nonnegative().optional(),
    })
    .optional(),
  run: z.string().optional(),
  session: z.string().optional(),
  deadline: z.number().optional(),
  output: z.string().max(12000).optional(),
  review: z
    .strictObject({ at: z.number(), outcome: z.enum(["verified", "follow_up"]), note: label(1000) })
    .optional(),
  events: z.array(z.string().max(200)).max(32),
  minutes: z.number().int().min(0).max(360),
});
export type Job = z.infer<typeof job>;
const webTitle = label(180).refine((v) => !/[\p{Cc}\p{Cf}<>]/u.test(v));
const webThread = id.regex(/^[0-9a-f-]{36}$/);
const chatWatch = z.strictObject({
  project: id,
  thread: webThread,
  title: webTitle,
  source: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,120}$/)
    .optional(),
  binding: z.string().regex(/^[a-f0-9]{64}$/),
  checked: z.int().positive(),
  seen: z.int().positive(),
  updated: z.int().positive(),
  state: z.enum(["unknown", "matched"]),
});
export type ChatWatch = z.infer<typeof chatWatch>;
export type ChatNotice = Pick<ChatWatch, "project" | "thread" | "title" | "checked"> & {
  state: "baseline" | "changed" | "unknown" | "paused" | "disabled";
  updated?: number;
};
export function notices(chats: ChatWatch[] | undefined, b: Brief, enabled: boolean): ChatNotice[] {
  return (chats ?? []).map(({ project, thread, title, checked, seen, state, updated }) => {
    const current = b.projects.find((p) => p.key === project);
    const status = !enabled
      ? "disabled"
      : !current || current.parked
        ? "paused"
        : state === "unknown"
          ? "unknown"
          : updated > seen
            ? "changed"
            : "baseline";
    return {
      project,
      thread,
      title,
      checked,
      state: status,
      updated: ["changed", "baseline"].includes(status) ? updated : undefined,
    };
  });
}
export function activitySummary(chats: ChatNotice[], project: string) {
  const rows = chats.filter(
    (c) => (!project || c.project === project) && c.state !== "disabled" && c.state !== "paused",
  );
  if (!rows.length) return;
  return {
    source: "Local ChatGPT catalogue, timestamps only. No message content or cloud confirmation.",
    changed: rows.filter((c) => c.state === "changed").length,
    unknown: rows.filter((c) => c.state === "unknown").length,
    total: rows.length,
    items: rows
      .filter((c) => c.state === "changed")
      .sort((a, b) => b.updated! - a.updated!)
      .slice(0, 6)
      .map((c) => ({ title: c.title, updated: c.updated, checked: c.checked })),
  };
}
const settings = z.strictObject({
  dailyVoice: z.int().min(1).max(1440).optional(),
  dailyText: z.int().min(1).max(10000).optional(),
  profile: z
    .string()
    .trim()
    .max(1200)
    .refine((s) => !credentialText(s)),
  voice: z.boolean(),
  text: z.boolean(),
  share: z.boolean(),
  saveCalls: z.boolean(),
  readCodex: z.boolean().optional(),
  shareCodex: z.boolean().optional(),
  shareMemory: z.boolean().optional(),
  shareDay: z.boolean().optional(),
  shareTasks: z.boolean().optional(),
  shareAgentChecks: z.boolean().optional(),
  sharePurpose: z.boolean().optional(),
  shareResults: z.boolean().optional(),
  shareChatGPT: z.boolean().optional(),
  shareBrowser: z.boolean().optional(),
  shareReferences: z.boolean().optional(),
  widget: z.boolean(),
  minutes: z.int().min(1).max(60),
});
export type Settings = z.infer<typeof settings>;
export const defaults: Settings = {
  profile: "",
  voice: false,
  text: false,
  share: false,
  saveCalls: false,
  widget: false,
  minutes: 5,
};
const taskFields = {
  title: label(160).refine((t) => !/[\p{Cc}\p{Cf}]/u.test(t)),
  dueDate: homeDeadlineSchema.shape.dueDate.nullable(),
};
export const spokenTask = z.strictObject({
  title: taskFields.title,
  project: label(48).optional(),
  dueDate: homeDeadlineSchema.shape.dueDate.optional(),
});
const destination = { project: key, name: z.union([label(48), z.literal("")]) };
const followUp = z.strictObject({
  id,
  at: z.int().nonnegative(),
  ...taskFields,
  ...destination,
  state: z.enum(["draft", "checking", "saved"]),
  savedAt: z.int().nonnegative().optional(),
});
export type FollowUp = z.infer<typeof followUp>;
export const sameTitle = (a: string, b: string) => {
  const normalize = (t: string) => t.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
  return normalize(a) === normalize(b);
};
export const spokenFocus = z.strictObject({ project: label(48), choice: z.enum(focusRequests) });
const focusChange = z
  .strictObject({
    id,
    project: id,
    name: label(48),
    at: z.int().nonnegative(),
    choice: z.enum(focusRequests),
    priority: z.enum(["urgent", "high", "normal", "low"]),
    stage: z.enum(["planning", "active", "blocked", "paused"]),
    state: z.enum(["draft", "checking", "saved"]),
    tracker: z.int().nonnegative().optional(),
    savedAt: z.int().nonnegative().optional(),
  })
  .refine(
    (r) =>
      (r.state === "draft") === (r.tracker === undefined) &&
      (r.state === "saved") === (r.savedAt !== undefined),
  );
export type FocusChange = z.infer<typeof focusChange>;
export const book = z.strictObject({
  screenshotFolders: z.array(screenshotSlot).max(8).refine(rows =>
    new Set(rows.map(r => r.project)).size === rows.length &&
    new Set(rows.map(r => r.folder)).size === rows.length).optional(),
  meter: meter.optional(),
  // Only the journal writer maintains this boundary. It is not a request field.
  workerOnlySince: z.int().nonnegative().optional(),
  version: z.literal(1),
  revision: z.int().nonnegative(),
  settings,
  web: z.array(chatWatch).max(64).optional(),
  references: z.array(reference).max(64).optional(),
  browser: z.array(browserChat).max(64).optional(),
  lines: z.array(line).max(20000),
  visuals: z.array(visual).max(512),
  followUps: z.array(followUp).max(120).optional(),
  focusChanges: z.array(focusChange).max(120).optional(),
  jobs: z.array(job).max(500),
  receipts: z.array(z.strictObject({ id, hash: z.string(), at: z.number() })).max(2000),
  usage: z.strictObject({ calls: z.int(), seconds: z.int(), turns: z.int(), tokens: z.int() }),
});
export type Book = z.infer<typeof book>;
export function blank(): Book {
  return {
    version: 1,
    revision: 0,
    settings: { ...defaults },
    lines: [],
    visuals: [],
    jobs: [],
    receipts: [],
    usage: { calls: 0, seconds: 0, turns: 0, tokens: 0 },
  };
}
export const command = z.discriminatedUnion("type", [
  screenshotRequest,
  copyProjects,
  z.strictObject({
    type: z.literal("copyDecision"),
    project: id,
    name: label(48),
    from: z.enum(["conversation", "notebook"]),
    entry: id,
    proof: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  saveReferences,
  trackReferences,
  watchReferences,
  watchList,
  stopList,
  checkList,
  reviewReference,
  stopMatching,
  dropReference,
  z.strictObject({
    type: z.literal("proposeFocus"),
    project: id,
    name: label(48),
    choice: z.enum(focusRequests),
    call: id.optional(),
  }),
  z.strictObject({
    type: z.literal("applyFocus"),
    id,
    tracker: z.int().nonnegative(),
    choice: z.enum(focusRequests),
    project: id,
  }),
  z.strictObject({ type: z.literal("checkFocus"), id }),
  z.strictObject({ type: z.literal("dismissFocus"), id, state: z.enum(["draft", "checking", "saved"]) }),
  z.strictObject({ type: z.literal("proposeTask"), call: id.optional(), ...taskFields, ...destination }),
  z.strictObject({
    type: z.literal("createTask"),
    id,
    ...taskFields,
    ...destination,
    tracker: z.int().nonnegative(),
  }),
  z.strictObject({ type: z.literal("checkTask"), id }),
  z.strictObject({ type: z.literal("dismissTask"), id, state: z.enum(["draft", "checking", "saved"]) }),
  z.strictObject({ type: z.literal("attachBrowser"), project: id, offer, write: z.boolean() }),
  z.strictObject({ type: z.literal("detachBrowser"), grant: id }),
  z.strictObject({ type: z.literal("linkChat"), project: id, thread: webThread, title: webTitle }),
  z.strictObject({ type: z.literal("checkChats"), project: id }),
  z.strictObject({ type: z.literal("reviewChat"), thread: webThread, updated: z.int().positive() }),
  z.strictObject({ type: z.literal("unlinkChat"), thread: webThread }),
  z.strictObject({ type: z.literal("settings"), value: settings }),
  z.strictObject({
    type: z.literal("inspect"),
    asset: id,
    project: key,
    question: label(1000),
    consent: z.literal(true),
  }),
  z.strictObject({ type: z.literal("say"), text: label(4000), project: key }),
  z.strictObject({
    type: z.literal("remember"),
    frame: frame.optional(),
    originCall: id.optional(),
    text: label(4000),
    kind: z.enum(["decision", "note"]),
    project: key,
  }),
  z.strictObject({ type: z.literal("forget"), line: id }),
  z.strictObject({
    type: z.literal("visual"),
    originCall: id.optional(),
    step: z.int().min(1).max(32).optional(),
    project: key,
    title: label(100),
    kind: z.enum(["image", "document", "concept", "plan"]),
    content: z.string().max(3500000),
  }),
  z.strictObject({
    type: z.literal("chart"),
    project: key,
    name: label(100),
    step: z.int().min(1).max(12).optional(),
    originCall: id.optional(),
  }),
  z.strictObject({ type: z.literal("discuss"), frame, project: key, call: id, consent: z.literal(true) }),
  z.strictObject({ type: z.literal("show"), originCall: id.optional(), frame, project: key }),
  z.strictObject({ type: z.literal("remove"), asset: id }),
  z.strictObject({ type: z.literal("archiveCall"), ...destination, review: reviewedCall }),
  z.strictObject({ type: z.literal("import"), project: key, notes: z.array(label(2000)).min(1).max(50) }),
  z.strictObject({
    type: z.literal("draft"),
    previous: id.optional(),
    originCall: id.optional(),
    browser: id.optional(),
    thread: id.optional(),
    project: key,
    prompt: label(4000),
    minutes: z.int().min(1).max(360),
  }),
  z.strictObject({
    type: z.literal("untrack"),
    id,
    digest: z.string().length(64),
    acknowledge: z.literal(true),
  }),
  z.strictObject({
    type: z.literal("review"),
    id,
    outcome: z.enum(["verified", "follow_up"]),
    note: label(1000),
  }),
  z.strictObject({
    type: z.literal("work"),
    id,
    action: z.enum(["approve", "discard", "check", "stop", "pause", "resume"]),
    queueId: id.optional(),
    digest: z.string().length(64),
  }),
  z.strictObject({
    type: z.literal("transcript"),
    call: id,
    project: key,
    role: z.enum(["user", "atlas"]),
    text: label(6000),
  }),
  z.strictObject({ type: z.literal("clear"), confirm: z.literal("ERASE") }),
]);
export type Command = z.infer<typeof command>;
export const mutation = z.strictObject({ id, revision: z.int().nonnegative(), command });
export type HistoryPage = { lines: Line[]; older: boolean };
const localLabel = (max: number) => label(max).refine((v) => !/[\p{Cc}\p{Cf}]/u.test(v));
export const codexLink = z.strictObject({
  project: id,
  thread: id.regex(/^[0-9a-f-]+$/),
  title: localLabel(200),
  cwd: localLabel(4096).refine(
    (v) =>
      v.startsWith("/") && !v.startsWith("//") && !v.split("/").some((part) => part === "." || part === ".."),
  ),
});
export type CodexLink = z.infer<typeof codexLink>;

// Only migrate local references for the chosen tracker project. Drop every other field
// including executable names, profile locations, provider values and old project IDs.
export function previousLinks(value: unknown, project: string, name: string) {
  const page = z
    .object({
      version: z.literal(1),
      targets: z
        .array(
          z.object({
            hostId: z.string(),
            projectName: z.string(),
            threadId: z.string(),
            threadTitle: z.string(),
            cwd: z.string(),
          }),
        )
        .max(500),
    })
    .parse(value);
  const links = page.targets
    .filter((t) => t.hostId === "local" && t.projectName === name)
    .map((t) =>
      codexLink.parse({
        project,
        thread: t.threadId,
        title: t.threadTitle,
        cwd: t.cwd,
      }),
    );
  if (new Set(links.map((l) => l.thread)).size !== links.length) throw Error();
  return links;
}

export type CodexUpdate = {
  thread: string;
  title: string;
  checked: number;
  state: "unavailable" | "unconfirmed" | "saved" | "withheld";
  at?: number;
  turn?: string;
  output?: string;
  truncated?: boolean;
  tools: string[];
};
export type Snapshot = Omit<
  Book,
  "screenshotFolders" | "meter" | "workerOnlySince" | "receipts" | "web" | "browser" | "references"
> &
  HistoryPage & {
    references?: (Omit<Reference, "retry"> & { attempted?: number; list?: Omit<ListCheck, "anchor"> })[];
    brief: Brief;
    // Time only. No transcript excerpts or cached reply bodies.
    lastSpeech?: number;
    desktopActivity?: {
      project: string;
      title: string;
      state: CodexUpdate["state"] | "unchecked";
      at?: number;
      checked?: number;
    }[];
    chatgpt?: ChatNotice[];
    browser?: BrowserRead[];
    views: Record<string, Frame>;
    config: {
      setup?: {
        file: "absent" | "access" | "invalid" | "unlinked" | "matched" | "preview";
        desktop: boolean;
        windows?: boolean;
        textProblem: boolean;
        voiceProblem: boolean;
        agentsProblem: boolean;
        codexLinks?: import("./codex-selection").BatchInfo;
        screenshotFolders?: FolderInfo[];
      };
      voice: boolean;
      text: string;
      agents: Record<string, string>;
      codex: string[];
      codexInvalid: boolean;
      catalogue?: boolean;
      bridge?: boolean;
      destinations: { project: string; thread: string; title: string }[];
      queueWarning: string;
    };
    available?: Allowance;
    call: string;
    callVersion?: number;
    recovery?: {
      ticket: string;
      startedAt: number;
      retryAt?: number;
      attempts: number;
      saving?: boolean;
    };
  };
export const freshFrame = (asset: string): Frame => ({ asset, x: 50, y: 50, zoom: 1, marks: [] });
export const activeJob = (j: Job) =>
  ["sending", "uncertain", "queued", "running", "waiting_for_approval", "stopping"].includes(j.status);
export type Connection = { answer: string; until: number; remainingMs?: number };
export const finalWords = z.strictObject({
  id,
  role: z.enum(["user", "atlas"]),
  project: key,
  text: label(6000),
});
export type FinalWords = z.infer<typeof finalWords>;
export const dayRequest = z.strictObject({
  project: key,
  name: z.union([label(48),z.literal("")]),
  zone: z.string().min(1).max(80),
  startHour:z.int().min(0).max(23),
  endHour:z.int().min(1).max(24),
  refresh:z.enum(["auto","slow","manual"]),
  minutes:z.int().min(1).max(720).optional(),
}).refine(r=>r.startHour<r.endHour && !!r.name===!!r.project);
export type DayRequest=z.infer<typeof dayRequest>;
export type WorkHours=Pick<DayRequest,"zone"|"startHour"|"endHour"|"refresh">;
export const calls = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("agentCheck"), id, request: agentSelection }),
  z.strictObject({ type: z.literal("projectTasks"), id, request: taskSearch }),
  z.strictObject({type:z.literal("day"),id,request:dayRequest}),
  z.strictObject({
    type: z.literal("start"),
    id,
    offer: z.string().startsWith("v=0").max(16000),
    project: key,
    driving: z.boolean(),
    resume: continuation.optional(),
    revision: z.int().nonnegative(),
  }),
  z.strictObject({ type: z.literal("browser"), id, project: id, grant: id }),
  z.strictObject({ type: z.literal("codex"), id, project: id }),
  z.strictObject({ type: z.literal("memory"), id, request: voiceMemory }),
  z.strictObject({ type: z.literal("recall"), id, project: key }),
  z.strictObject({ type: z.literal("beat"), id, activity: z.boolean() }),
  // Parse each excerpt independently after authenticating the call. A rejected
  // excerpt must never prevent hangup.
  z.strictObject({ type: z.literal("end"), id, tail: z.unknown().optional() }),
  z.strictObject({ type: z.literal("force"), ticket: id.optional() }),
]);
export type Call = z.infer<typeof calls>;
export type DeviceAccess = {
  id: string;
  name: string;
  created: number;
  until: number;
  models: boolean;
  work: boolean;
};
export type DeviceList = { origin: string; devices: (DeviceAccess & { verified?: number })[] };
