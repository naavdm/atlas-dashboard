import { digest } from "../files";
import {
  clockifyId,
  clockifyRegion,
  trackedTime,
  codingTime,
  rescueDays,
  rescuePulse,
  rescueWindow,
  timeLabel,
  type TrackedTime,
} from "../shared/connected-time";
import { counted } from "../shared/wording";
import { clean, list, object, SourceFailure, type Context } from "./common";

// UUIDv8 (custom deterministic) with the RFC variant. Use the same ID after
// reconnecting or editing a provider record so another import cannot duplicate it.
function entryId(source: "toggl" | "clockify", workspace: number | string, entry: number | string) {
  const h = digest(["atlas." + source + ".v1", workspace, entry]);
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    "8" + h.slice(13, 16),
    ((parseInt(h[16], 16) & 3) | 8).toString(16) + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
}

function instant(v: unknown) {
  if (typeof v !== "string") return NaN;
  const day = Date.parse(v.slice(0, 10));
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== v.slice(0, 10)) return NaN;
  return /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d\d:\d\d)$/.test(v) ? Date.parse(v) : NaN;
}
function providerId(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0;
}

// One read, limited to entries starting in a rolling week. Running timers
// and records without both boundaries cannot become verified intervals.
export async function toggl({ get, warnings }: Context) {
  const now = Date.now(),
    start = now - 7 * 86400_000;
  const query = new URLSearchParams({
    start_date: new Date(start).toISOString(),
    end_date: new Date(now).toISOString(),
    meta: "true",
  });
  const reply = await get("https://api.track.toggl.com/api/v9/me/time_entries?" + query);
  const rows = list(Array.isArray(reply) ? reply : object(reply).items);
  const done: TrackedTime = [];
  const seen = new Set<string>();
  let invalid = 0,
    pending = 0;
  for (const row of rows) {
    if (row.server_deleted_at || (typeof row.duration === "number" && row.duration < 0)) {
      pending++;
      continue;
    }
    const workspace = row.workspace_id ?? row.wid;
    const from = instant(row.start),
      until = instant(row.stop);
    if (
      !providerId(workspace) ||
      !providerId(row.id) ||
      !Number.isFinite(from) ||
      typeof row.duration !== "number" ||
      !Number.isSafeInteger(row.duration) ||
      row.duration <= 0 ||
      from < start - 1000 ||
      from > now
    ) {
      invalid++;
      continue;
    }
    if (row.stop === null) {
      pending++;
      continue;
    }
    if (
      !Number.isFinite(until) ||
      until <= from ||
      until > now ||
      until - from > 86400_000 ||
      Math.abs(until - from - row.duration * 1000) > 1000
    ) {
      invalid++;
      continue;
    }
    const id = entryId("toggl", workspace, row.id);
    if (seen.has(id)) continue;
    seen.add(id);
    done.push({ id, from, until, project: clean(row.project_name, 120) });
  }
  if (invalid && !done.length && !pending)
    throw new SourceFailure("No valid Toggl intervals. Check the source format and times.");
  if (invalid)
    warnings.push(counted(invalid, "inconsistent time entry", "inconsistent time entries") + " omitted.");
  if (pending) warnings.push("Running, deleted or unfinished entries were excluded.");
  if (done.length > 500) warnings.push("Showing the newest 500 completed intervals.");
  const times = trackedTime.parse(done.sort((a, b) => b.from - a.from).slice(0, 500));
  return {
    summary: counted(times.length, "completed interval") + " · Last 7 days",
    trackedTime: times,
    items: [],
  };
}

// Keep daily coding estimates separate from user-confirmed work and billing.
// Only aggregate time and project labels cross the adapter boundary.
export async function wakatime({ get, warnings }: Context) {
  const reply = object(
    await get("https://wakatime.com/api/v1/users/current/summaries?range=Last%207%20Days"),
  );
  const seen = new Set<string>();
  let limited = false,
    missing = false;
  const days = list(reply.data).map((row) => {
    const day = object(row.range).date;
    if (typeof day !== "string" || seen.has(day))
      throw new SourceFailure("Check the dates returned by WakaTime.");
    seen.add(day);
    if (!row.projects) missing = true;
    const projects = list(row.projects ?? []);
    if (projects.length > 100) limited = true;
    return {
      day,
      seconds: object(row.grand_total).total_seconds,
      projects: projects.slice(0, 100).map((p) => ({
        name: clean(p.name, 120),
        seconds: p.total_seconds,
      })),
    };
  });
  const checked = codingTime.safeParse(days);
  if (!checked.success)
    throw new SourceFailure("Check the WakaTime summary format, dates and project access.");
  if (limited) warnings.push("Up to 100 project labels per day are shown.");
  if (missing) warnings.push("Project breakdown missing for some days. Check the token scope.");
  const valid = checked.data.sort((a, b) => b.day.localeCompare(a.day));
  const seconds = valid.reduce((n, d) => n + d.seconds, 0);
  return {
    summary: valid.length
      ? timeLabel(seconds) + " estimated coding · " + counted(valid.length, "day")
      : "No daily estimates returned",
    codingTime: valid,
    items: [],
  };
}

// https://www.rescuetime.com/developers — Daily Summary Feed, completed
// account-local dates only. The API also returns categories. Never pass them
// past the reader, or request app, website, project or activity details.
export async function rescuetime({ get, warnings }: Context) {
  const raw = await get("https://www.rescuetime.com/anapi/daily_summary_feed");
  if (!Array.isArray(raw) || raw.length > rescueWindow)
    throw new SourceFailure("Expected up to 14 daily summaries from RescueTime.");
  let badScore = false;
  const checked = rescueDays.safeParse(
    list(raw).map((row) => {
      const score = rescuePulse.nullable().safeParse(row.productivity_pulse ?? null);
      if (!score.success) badScore = true;
      return { day: row.date, hours: row.total_hours, pulse: score.success ? score.data : null };
    }),
  );
  if (!checked.success) throw new SourceFailure("Check the dates and daily hours returned by RescueTime.");

  // The account zone isn't part of this feed. All dates must fit one
  // 14-day window ending yesterday for a possible local date (UTC−12 to
  // UTC+14). Don't reinterpret them in the desktop's or workspace's zone.
  const now = Date.now();
  const dayMs = 86_400_000;
  let earliest = Math.floor((now - 12 * 3_600_000) / dayMs);
  let latest = Math.floor((now + 14 * 3_600_000) / dayMs);
  const days = checked.data.sort((a, b) => b.day.localeCompare(a.day));
  for (const [i, row] of days.entries()) {
    const day = Date.parse(row.day) / dayMs;
    earliest = Math.max(earliest, day + 1);
    latest = Math.min(latest, day + rescueWindow);
    if (earliest > latest || row.day === days[i - 1]?.day)
      throw new SourceFailure("RescueTime returned repeated or unexpected dates. Check the system clock and retry.");
  }
  if (badScore) warnings.push("An invalid Productivity Pulse was omitted. The recorded hours are still shown.");
  const seconds = days.reduce((sum, d) => sum + d.hours * 3600, 0);
  return {
    summary: days.length
      ? timeLabel(seconds) + " tracked · " + days.length + " of 14 days reported"
      : "No daily activity returned for the past 14 days",
    rescueDays: days,
    items: [],
  };
}

// Clockify API v1. The workspace and region are pinned by the owner.
// A caller cannot supply another person's ID. User details stay in the adapter.
export async function clockify({ get, config, warnings }: Context) {
  const region = clockifyRegion.parse(config.clockifyRegion ?? "api");
  const workspace = clockifyId.parse(config.target);
  const base = "https://" + region + ".clockify.me/api/v1";
  const me = object(await get(base + "/user?include-memberships=false"));
  const user = clockifyId.safeParse(me.id);
  if (!user.success)
    throw new SourceFailure("Clockify did not identify this user. Check the API key and workspace region.");

  const now = Math.floor(Date.now() / 1000) * 1000;
  const start = now - 7 * 86400_000;
  const stamp = (value: number) => new Date(value).toISOString().replace(".000Z", "Z");
  const pageSize = 200;
  const query = new URLSearchParams({
    start: stamp(start),
    end: stamp(now),
    "page-size": String(pageSize),
    page: "1",
    hydrated: "true",
  });
  const result = await get(
    base + "/workspaces/" + workspace + "/user/" + user.data + "/time-entries?" + query,
  );
  const rows = list(result);
  let malformed = 0,
    skipped = 0,
    noLabels = false;
  const intervals = new Map<string, TrackedTime[number]>();
  for (const row of rows) {
    // When the provider includes identity on hydrated rows, require it to
    // agree with the exact current-user request. Never import other users.
    const person = row.userId ?? (row.user ? object(row.user).id : undefined);
    const team = row.workspaceId ?? (row.workspace ? object(row.workspace).id : undefined);
    if ((person !== undefined && person !== user.data) || (team !== undefined && team !== workspace))
      throw new SourceFailure(
        "Clockify returned entries for a different user or workspace. Check the connection.",
      );
    if (row.type !== undefined && row.type !== "REGULAR") {
      skipped++;
      continue;
    }
    if (!clockifyId.safeParse(row.id).success || !row.timeInterval) {
      malformed++;
      continue;
    }
    const times = object(row.timeInterval);
    if (times.end === null) {
      skipped++;
      continue;
    }
    const from = instant(times.start),
      until = instant(times.end);
    if (
      !Number.isFinite(from) ||
      !Number.isFinite(until) ||
      from < start ||
      until <= from ||
      until > now ||
      until - from > 86400_000
    ) {
      malformed++;
      continue;
    }
    const project = clean(row.project ? object(row.project).name : row.projectName, 120);
    if (!project && row.projectId) noLabels = true;
    const id = entryId("clockify", workspace, String(row.id));
    if (!intervals.has(id)) intervals.set(id, { id, project, from, until });
  }
  if (malformed && !intervals.size && !skipped)
    throw new SourceFailure("No valid Clockify intervals. Check the source format and times.");
  if (malformed)
    warnings.push(counted(malformed, "inconsistent time entry", "inconsistent time entries") + " omitted.");
  if (skipped) warnings.push("Breaks and unfinished timers were excluded.");
  if (noLabels)
    warnings.push("Some Clockify project names were unavailable. Assign projects when importing.");
  if (rows.length >= pageSize) warnings.push("This read covers only the first 200 returned entries.");
  const times = trackedTime.parse([...intervals.values()].sort((a, b) => b.from - a.from).slice(0, pageSize));
  return {
    summary: counted(times.length, "completed interval") + " · Last 7 days",
    trackedTime: times,
    items: [],
  };
}
