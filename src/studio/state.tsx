import type { SetupSnapshot } from "@shared/setup-draft";
import { displayRate } from "@shared/currency";
import { themeLibrary } from "./appearance";
import { homeWidgetIds } from "@shared/atlas-home-preferences";
import type { CardId } from "@shared/cards";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { workspaceRequest, WorkspaceRequestError } from "../api/workspace";
import {
  newPlanner,
  plannerSchema,
  readPlannerSnapshot,
  type Planner,
  type PlannerChange,
} from "@shared/planner";
import { responsive } from "@shared/usage-steps";
import { todosSchema, type TodoCommand, type Todos } from "@shared/todos";
import { primeUsage, type UsageWorkspace } from "./usage-prime";
import type { ProjectCommand } from "@shared/projects";
import { homeDeadlinesSchema } from "@shared/atlas-home";
import { calendarsSchema } from "@shared/calendar";
import { calendarClock, startClock, validZone } from "../lib/zoned";

export const preferencesSchema = z.object({
  timeZone: z
    .string()
    .max(80)
    .refine((z) => z === "" || validZone(z))
    .catch(""),
  dateStyle: z.enum(["regional", "iso"]).default("regional"),
  displayAtStartup: z.boolean().default(false),
  coverAtStartup: z.boolean().default(false),
  displayAllowed: z.array(z.enum(homeWidgetIds)).max(homeWidgetIds.length).nullable().default(null),
  side: z.enum(["left", "right"]).default("left"),
  priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
  method: z
    .enum(["auto", "tasks", "milestones", "weighted", "manual", "agent", "github", "hybrid"])
    .default("auto"),
  sidebar: z.enum(["auto", "open", "icons", "hidden"]).default("auto"),
  order: z.array(z.string().max(40)).max(50).default([]),
  hidden: z.array(z.string().max(40)).max(50).default([]),
  themes: themeLibrary,
  theme: z.enum(["aurora", "ion"]).catch("aurora"),
  density: z.enum(["compact", "normal", "large"]).default("normal"),
  restTwin: z.boolean().catch(true),
  motion: z.enum(["system", "full", "balanced", "low", "still"]).default("system"),
  temperature: z.enum(["C", "F"]).default("C"),
  clock: z.enum(["auto", "12", "24"]).default("auto"),
  firstDay: z.enum(["mon", "sun"]).default("mon"),
  weekGoal: z.number().int().min(1).max(168).default(20),
  displayRate: displayRate.nullable().catch(null),
  budget: z.number().min(0).max(10000000).default(0),
  budgetBasis: z.enum(["expenses", "billed", "estimate", "equivalent"]).catch("expenses"),
  usageQuiet: z
    .object({
      from: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
      to: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    })
    .refine((h) => h.from !== h.to)
    .nullable()
    .catch(null),
  briefingTopics: z
    .array(z.enum(["agenda", "priorities", "targets", "agents", "quota"]))
    .min(1)
    .max(5)
    .default(["agenda", "priorities", "targets", "agents", "quota"]),
  personalInsights: z.boolean().default(false),
  // Only rule IDs and period boundaries, no values or personal text.
  hiddenInsights: z
    .array(z.string().regex(/^\d{4}-\d{2}-\d{2}:(7|28|90):[a-z-]{1,32}$/))
    .max(120)
    .catch([]),
  insightTopics: z
    .array(z.enum(["tasks", "time", "usage", "goals", "routines", "projects", "calendar", "automations"]))
    .default(["tasks", "time", "usage", "goals", "routines", "projects", "calendar", "automations"]),
  keepQuota: z.boolean().default(true),
  quotaArchive: z.boolean().default(false),
  quotaThreshold: z.number().int().min(1).max(95).default(15),
  reminders: z.boolean().default(false),
  desktopAlerts: z.boolean().default(false),
  reminderItems: z
    .array(
      z.enum([
        "tasks",
        "events",
        "deadlines",
        "jobs",
        "budget",
        "connections",
        "habits",
        "goals",
        "builds",
        "quota",
      ]),
    )
    .default(["tasks", "events", "deadlines", "jobs", "budget", "connections"]),
  lead: z.union([z.literal(5), z.literal(15), z.literal(30), z.literal(60)]).default(15),
  contrast: z.boolean().default(false),
  hideName: z.boolean().default(false),
  maskIdle: z.number().int().min(0).max(240).default(0),
  maskHidden: z.boolean().default(false),
  keyboard: z.boolean().default(true),
  privateAlerts: z.boolean().default(true),
  startup: z
    .enum([
      "home",
      "tasks",
      "routines",
      "calendar",
      "projects",
      "goals",
      "time",
      "personal",
      "agents",
      "activity",
      "automations",
      "notes",
      "usage",
      "insights",
    ])
    .default("home"),
  quietStart: z.number().int().min(0).max(23).default(22),
  quietEnd: z.number().int().min(0).max(23).default(7),
  taskView: z
    .enum([
      "open",
      "today",
      "upcoming",
      "scheduled",
      "ready",
      "waiting",
      "late",
      "board",
      "inbox",
      "day",
      "timeline",
      "projects",
      "repeat",
      "tomorrow",
      "connected",
    ])
    .default("open"),
  agenda: z
    .array(z.enum(["events", "tasks", "connected", "deadlines", "projects", "routines", "goals"]))
    .default(["events", "tasks", "deadlines", "projects", "goals"]),
  refresh: z.enum(["auto", "slow", "manual"]).default("auto"),
  zones: z
    .array(
      z
        .string()
        .max(80)
        .refine((zone) => {
          try {
            new Intl.DateTimeFormat("en", { timeZone: zone });
            return !!zone;
          } catch {
            return false;
          }
        }),
    )
    .max(12)
    .default(["America/New_York", "Europe/London", "Asia/Tokyo"]),
  pinGoal: z.string().uuid().optional(),
  pinProject: z.string().max(48).optional(),
  pinProjectId: z.string().uuid().optional(),
  startHour: z.number().int().min(0).max(23).default(9),
  endHour: z.number().int().min(1).max(24).default(17),
});
export type Preferences = z.infer<typeof preferencesSchema>;
export type Workspace = {
  id: string;
  preview?: boolean;
  name: string;
  quotaSources: { codex: boolean; claude: boolean };
};
type Context = {
  workspace: Workspace;
  now: number;
  today: string;
  timeZone: string;
  prefs: Preferences;
  configure: (patch: Partial<Preferences>) => boolean;
  homeSuggestions?: React.ReactNode;
  openSetup: (mode: "guided" | "ai") => void;
  editAppearance: () => void;
  placeCard: (id: CardId) => void;
  failed: boolean;
  canAnimate: boolean;
  lightweight: boolean;
  masked: boolean;
  inDisplay: boolean;
};
export const Studio = createContext<Context | null>(null);
export function useStudio() {
  const value = useContext(Studio);
  if (!value) throw Error("Workspace missing");
  return value;
}
export function useMedia(rule: string) {
  const [yes, set] = useState(() => matchMedia(rule).matches);
  useEffect(() => {
    const m = matchMedia(rule);
    const update = () => set(m.matches);
    update();
    m.addEventListener("change", update);
    return () => m.removeEventListener("change", update);
  }, [rule]);
  return yes;
}
export const prefsKey = (id: string) => "atlas.studio.v1:" + id;
// The first desktop beta saved a full preference object with a single
// built-in appearance, before the theme picker existed. Keep that Ion
// appearance on upgrades and restores. New or sparse profiles use Aurora.
export const savedPreferences = z.preprocess((value) => {
  if (value && typeof value === "object" && !("theme" in value) &&
      "density" in value && "clock" in value && "firstDay" in value && "motion" in value)
    return { ...value, theme: "ion" };
  return value;
}, preferencesSchema);

export function storedPreferences(id: string) {
  try {
    return savedPreferences.parse(JSON.parse(localStorage.getItem(prefsKey(id)) ?? "{}"));
  } catch {
    return preferencesSchema.parse({});
  }
}
export function useDevice(workspace: Workspace, masked: boolean) {
  const key = prefsKey(workspace.id);
  const read = () => storedPreferences(workspace.id);
  const [prefs, setPrefs] = useState(read);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now);
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const small = useMedia("(max-width: 760px)");
  const [timeZone] = useState(() => startClock(prefs.timeZone, prefs.dateStyle === "iso"));
  const configure = useCallback(
    (patch: Partial<Preferences>) => {
      const next = preferencesSchema.parse({ ...prefs, ...patch });
      try {
        localStorage.setItem(key, JSON.stringify(next));
        setPrefs(next);
        setFailed(false);
        return true;
      } catch {
        if (!patch.themes) setPrefs(next);
        setFailed(true);
        return false;
      }
    },
    [key, prefs],
  );
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === key || !e.key) setPrefs(read());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  useEffect(() => {
    if (masked) return;
    const tick = () => {
      if (!document.hidden) setNow(Date.now());
    };
    setNow((last) => (Date.now() - last >= 1000 ? Date.now() : last));
    const timer = setInterval(tick, 30000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [masked]);
  return {
    failed,
    workspace,
    prefs,
    configure,
    masked,
    now,
    today: calendarClock.day(now),
    timeZone,
    lightweight: prefs.motion === "balanced" || (prefs.motion === "system" && small),
    canAnimate: !reduced && prefs.motion !== "still" && prefs.motion !== "low" && !masked,
  };
}

export const endpoint = (kind: string, id: string) => "/atlas/owner/" + kind + "/" + encodeURIComponent(id);
// Stamps belong to the exact decoded snapshot. A mutation, restore, query
// eviction or manual cache replacement forces a new full read.
const stamps = new WeakMap<object, string>();
async function loadResource<T>(
  path: string,
  schema: z.ZodType<T>,
  watch: boolean,
  previous?: T,
  decode?: (input: unknown) => Promise<T>,
) {
  if (!watch) return schema.parse(await workspaceRequest(path));
  const known = previous && typeof previous === "object" ? stamps.get(previous) : undefined;
  const response = await workspaceRequest<{ stamp?: string; unchanged?: boolean; snapshot?: unknown }>(
    path,
    "GET",
    undefined,
    10000,
    known || "initial",
  );
  if (known && response.unchanged && response.stamp === known && previous) return previous;
  const input = response.snapshot ?? response;
  const snapshot = decode ? await decode(input) : schema.parse(input);
  if (response.stamp && snapshot && typeof snapshot === "object") stamps.set(snapshot, response.stamp);
  return snapshot;
}
// Project staged records for the preview’s observers only. React Query
// continues to hold the saved snapshot for every other dashboard view.
export const SetupProjection = createContext<SetupSnapshot | undefined>(undefined);
export function useResource<T>(
  kind: string,
  schema: z.ZodType<T>,
  enabled = true,
  interval = 60000,
  reader?: (path: string, previous: T | undefined, workspace: UsageWorkspace) => Promise<T>,
  projection?: T,
) {
  const {
    workspace: { id },
    prefs,
    masked,
    timeZone,
  } = useStudio();
  const client = useQueryClient();
  const watch = ["planner", "todos", "calendars", "deadlines"].includes(kind);
  return useQuery<T>({
    queryKey: ["atlas-home", kind, id],
    enabled: enabled && !projection && !masked,
    select: projection ? () => projection : undefined,
    queryFn: ({ queryKey }) =>
      reader
        ? reader(endpoint(kind, id), client.getQueryData<T>(queryKey), { client, id, timeZone })
        : loadResource(endpoint(kind, id), schema, watch, client.getQueryData<T>(queryKey)),
    structuralSharing: !watch,
    staleTime: 12000,
    retry: false,
    refetchOnWindowFocus: !masked && prefs.refresh !== "manual",
    refetchInterval:
      interval && !masked && prefs.refresh !== "manual"
        ? interval * (prefs.refresh === "slow" ? 5 : 1)
        : false,
  });
}
export const useDeadlines = (enabled = true) => useResource("deadlines", homeDeadlinesSchema, enabled);
export const useCalendars = (enabled = true) => useResource("calendars", calendarsSchema, enabled);
async function readTodos(path: string, previous: Todos | undefined, workspace: UsageWorkspace) {
  const todos = await loadResource(path, todosSchema, true, previous);
  if (todos.projects !== previous?.projects) await primeUsage(workspace, { todos });
  return todos;
}
async function readPlanner(path: string, previous: Planner | undefined, workspace: UsageWorkspace) {
  const planner = await loadResource(path, plannerSchema, true, previous, (input) =>
    responsive(readPlannerSnapshot(input)),
  );
  if (planner !== previous) await primeUsage(workspace, { planner });
  return planner;
}
export const useTodoData = (enabled = true) =>
  useResource("todos", todosSchema, enabled, undefined, readTodos, useContext(SetupProjection)?.todos);
export const usePlannerData = (enabled = true) =>
  useResource(
    "planner",
    plannerSchema,
    enabled,
    undefined,
    readPlanner,
    useContext(SetupProjection)?.planner,
  );
export function problem(e: unknown) {
  return e instanceof WorkspaceRequestError
    ? e.message
    : "Couldn’t confirm the update. Check your connection and try again.";
}
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  async function run(fn: () => Promise<unknown>) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
      return true;
    } catch (e) {
      setError(problem(e));
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

function useWrite<T extends { revision: number }>(kind: string, schema: z.ZodType<T>, data: T | undefined) {
  const { workspace } = useStudio();
  const client = useQueryClient();
  const action = useAction();
  const pending = useRef<{ signature: string; expectedRevision: number; requestId: string } | null>(null);
  const lastConflict = useRef(false);
  const key = ["atlas-home", kind, workspace.id];
  async function write(body: object, resource = kind, revision = data?.revision) {
    lastConflict.current = false;
    if (revision === undefined) {
      action.setError("Wait for your workspace to load.");
      return false;
    }
    return action.run(async () => {
      const signature = JSON.stringify(body);
      if (signature !== pending.current?.signature)
        pending.current = { signature, expectedRevision: revision, requestId: crypto.randomUUID() };
      const { expectedRevision, requestId } = pending.current!;
      try {
        const send = () =>
          workspaceRequest(endpoint(resource, workspace.id), "POST", {
            ...body,
            expectedRevision,
            requestId,
          });
        // A lost response can turn a new project into a name conflict in the refreshed form.
        // Confirm that exact request once before refreshing. The store deduplicates by ID and hash.
        const result = schema.parse(
          await send().catch((e) => {
            if (
              "action" in body &&
              ["planDay", "bookForecast", "undoForecast"].includes(String(body.action)) &&
              e instanceof WorkspaceRequestError &&
              e.status === 503
            )
              return send();
            throw e;
          }),
        );
        await client.cancelQueries({ queryKey: key });
        client.setQueryData(key, result);
        if (kind === "todos")
          void client.invalidateQueries({ queryKey: ["atlas-home", "activity", workspace.id] });
        if (
          resource === "projects" &&
          "action" in body &&
          (body.action === "saveProject" || body.action === "removeProject")
        )
          await client.invalidateQueries({ queryKey: ["atlas-home", "planner", workspace.id] });
        if (resource === "planner" && "change" in body) {
          const c = body.change as PlannerChange;
          if (c.action === "remove" && c.collection === "goals")
            await client.invalidateQueries({ queryKey: ["atlas-home", "todos", workspace.id] });
        }
        pending.current = null;
      } catch (e) {
        lastConflict.current = e instanceof WorkspaceRequestError && e.status === 409;
        if (e instanceof WorkspaceRequestError && e.status < 500) pending.current = null;
        await client.invalidateQueries({ queryKey: key });
        // A project rename affects both task labels and planner references.
        if (kind === "planner" && e instanceof WorkspaceRequestError && e.status === 409)
          await client.invalidateQueries({ queryKey: ["atlas-home", "todos", workspace.id] });
        throw e;
      }
    });
  }
  return { ...action, write, lastConflict, hasPending: () => pending.current !== null };
}

export function usePlanner() {
  const query = usePlannerData();
  const { write, ...action } = useWrite("planner", plannerSchema, query.data);
  const save = (change: PlannerChange, revision?: number) => write({ change }, "planner", revision);
  return { query, data: query.data ?? newPlanner(), save, ...action };
}
type Change<T> = T extends unknown ? Omit<T, "expectedRevision" | "requestId"> : never;
export function useTasks() {
  const query = useTodoData();
  const { write, ...action } = useWrite("todos", todosSchema, query.data);
  const save = (change: Change<TodoCommand | ProjectCommand>, revision?: number) =>
    write(
      change,
      change.action === "transfer"
        ? "task-transfer"
        : [
              "saveProject",
              "removeProject",
              "review",
              "propose",
              "milestoneWork",
              "checkIn",
              "clearCheckIns",
              "logRelease",
              "editRelease",
              "removeRelease",
            ].includes(change.action)
          ? "projects"
          : "todos",
      revision,
    );
  return { query, data: query.data ?? { items: [], revision: 0, projects: [] }, save, ...action };
}
export function go(route: string, detail = "") {
  location.hash = route + (detail ? "/" + encodeURIComponent(detail) : "");
}
export function useRoute(startup: string) {
  const read = () => {
    const [key, raw] = location.hash.slice(1).split("/");
    try {
      return { key: key || "home", detail: decodeURIComponent(raw || "") };
    } catch {
      return { key: "home", detail: "" };
    }
  };
  const [route, set] = useState(() => (location.hash ? read() : { key: startup, detail: "" }));
  useEffect(() => {
    const update = () => set(read());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return route;
}
export { dayLabel, shift } from "../lib/dates";
export const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
export const percent = (n: number, d: number) => (d ? Math.round((100 * n) / d) : 0);
export const dateStamp = (at: string | number) =>
  calendarClock.iso ? calendarClock.input(at).replace("T", " ") : calendarClock.stamp.format(new Date(at));
