import type { Calendar } from "@shared/calendar";
import type { Connections } from "@shared/connections";
import type { Planner } from "@shared/planner";
import {
  forecastBlockLimit,
  type BookForecastCommand,
  type ScheduleOptions,
  type TaskBlock,
  type Todos,
} from "@shared/todos";
import { forecastInput, projectForecast, type ForecastInput, type Scenario } from "./project-forecast";
import { fits, minuteNumber } from "./time-slots";
import { createClock, validZone } from "./zoned";

export type ProposedBlock = BookForecastCommand["blocks"][number];
export const slotKey = ({ id, block }: ProposedBlock) => [id, block.day, block.from, block.until].join("/");
export const lengthOf = (b: TaskBlock) => minuteNumber(b.until) - minuteNumber(b.from);

export function scheduleOptions(
  input: ForecastInput,
  scenario: Scenario,
  milestone: number | null,
  buffer: number,
): ScheduleOptions {
  return {
    zone: input.zone,
    refresh: input.refresh,
    startHour: input.startHour,
    endHour: input.endHour,
    start: scenario.start || input.start,
    weekends: !!scenario.weekends,
    limit: scenario.limit || 1440,
    buffer,
    pace: !!scenario.pace,
    remaining: [...(scenario.remaining ?? [])],
    dates: [...(scenario.dates ?? [])],
    milestone,
  };
}

// A scenario changes the preview, never the saved milestones, deadlines or estimates.
// A request can select only a subset of this independently reproducible draft.
export function reservationDraft(input: ForecastInput, options: ScheduleOptions) {
  const forecast = projectForecast(input, {
    ...options,
    reserve: true,
    start: options.start < input.start ? input.start : options.start,
    dates: new Map(options.dates),
    remaining: new Map(options.remaining),
  });
  const all = forecast.rows
    .flatMap((row) => row.slots.map((block) => ({ id: row.task.id, block, row })))
    .sort((a, b) => a.block.day.localeCompare(b.block.day) || a.block.from.localeCompare(b.block.from));
  const slots = all.slice(0, forecastBlockLimit);
  const keys = new Map(slots.map((slot) => [slotKey(slot), slot]));
  return { forecast, slots, keys, truncated: all.length - slots.length };
}
export type ReservationDraft = ReturnType<typeof reservationDraft>;

// Rows are already in dependency order. A dependent can be reserved only
// after ALL of the remaining work for each prerequisite has a place.
export function resolveSelection(draft: ReservationDraft, requested: ReadonlySet<string>) {
  const done = new Set<string>();
  const unavailable = new Set<string>();
  for (const row of draft.forecast.rows) {
    if (row.deps.some((id) => !done.has(id))) {
      unavailable.add(row.task.id);
      continue;
    }
    if (row.finish && row.slots.every((block) => requested.has(slotKey({ id: row.task.id, block }))))
      done.add(row.task.id);
  }
  const picked = draft.slots.filter((s) => !unavailable.has(s.id) && requested.has(slotKey(s)));
  return { picked, unavailable };
}

export function reservationConflict(
  cmd: BookForecastCommand,
  data: Todos,
  planner: Planner,
  calendars: Calendar[],
  sources: Connections,
  now: number,
) {
  const { options } = cmd;
  if (!validZone(options.zone)) return "Choose a valid scheduling time zone.";
  const project = data.projects?.find((p) => p.name === cmd.project);
  if (!project) return "This project is no longer available.";
  const zone = createClock(options.zone);
  const input = forecastInput(project, data, planner, calendars, sources, now, options, zone);
  if (input.hold) return input.hold + ". Check the project before scheduling.";
  if (!input.days.length) return "Check your calendars before scheduling. " + input.cutoff;
  const draft = reservationDraft(input, options);
  const selected = new Set(cmd.blocks.map(slotKey));
  if (
    selected.size !== cmd.blocks.length ||
    cmd.blocks.some((s) => !draft.keys.has(slotKey(s)) || !fits(s.block, zone))
  )
    return "Your schedule changed. Review the latest available times before saving.";
  if (resolveSelection(draft, selected).picked.length !== selected.size)
    return "Select all sessions for the prerequisite tasks before booking dependent work.";
}
