import { useState } from "react";
import type { Item } from "@shared/planner";
import { elapsedMs } from "@shared/time-ledger";
import { calendarClock } from "../lib/zoned";
import { dateKey } from "./metrics";
import { usePlanner } from "./state";
import { repeatedMinute } from "./time-occurrence";
import { TimeLinks, useTimeProject, type TimeContext } from "./TimeLinks";
import { logged } from "./TimeSummary";
import { ErrorLine, FormActions, Modal, SaveForm } from "./ui";

type Entry = Item<"time">;

export function EditTime({
  record,
  initial,
  initialDay,
  close,
  onSaved,
}: {
  record?: Entry;
  initial: TimeContext;
  initialDay?: string;
  close: () => void;
  onSaved?: (entry: Entry) => void;
}) {
  const { save, busy, data, error, setError } = usePlanner();
  const [entry, set] = useState<Entry>(
    () =>
      record ?? {
        id: crypto.randomUUID(),
        kind: "manual",
        minutes: 30,
        ...initial,
        at: new Date().toISOString(),
      },
  );
  const link = useTimeProject(entry.project);
  const [originalProject] = useState(link.projectId);
  const current = record && data.time.find((r) => r.data.id === record.id)?.data;
  // An unrelated focus completion should not invalidate the draft. Only
  // allow a change to this row if it is the selected project's rename.
  const renamed = originalProject && link.query.data?.projects?.find((p) => p.id === originalProject)?.name;
  const original = record && renamed ? { ...record, project: renamed } : record;
  const changed =
    !!record &&
    JSON.stringify(current) !== JSON.stringify(record) &&
    JSON.stringify(current) !== JSON.stringify(original);
  const single = record?.blocks?.length === 1 ? record.blocks[0] : undefined;
  const originalDay = dateKey(single?.from ?? entry.at);
  const originalStart = single ? calendarClock.minute(single.from) : "";
  const [date, select] = useState(record ? originalDay : (initialDay ?? originalDay));
  const [start, clock] = useState(originalStart);
  const [picked, pick] = useState<number>();
  const choices = start && date ? repeatedMinute(date + "T" + start, calendarClock, single?.from) : undefined;
  const choice = choices?.find((item) => item.at === (picked ?? single?.from));
  const retimed =
    date !== originalDay ||
    start !== originalStart ||
    (!!choice && choice.at !== single?.from) ||
    (!!record && entry.minutes !== record.minutes);
  return (
    <Modal title={record ? "Edit time entry" : "Log time"} close={close} busy={busy}>
      <SaveForm
        busy={busy}
        className="st-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (changed) return;
          if (date > dateKey(Date.now())) return setError("Log completed work only.");
          const noon = calendarClock.instant(date + "T12:00");
          if (!Number.isFinite(noon)) return setError("Choose a valid date in " + calendarClock.zone + ".");
          const next = { ...entry, project: link.project };
          if (!record || retimed) {
            next.at = new Date(Math.min(Date.now(), noon)).toISOString();
            delete next.blocks;
            delete next.durationMs;
            if (start) {
              if (choices && !choice) return setError("Choose the first or second start time.");
              const from =
                choice?.at ??
                calendarClock.instant(date + "T" + start, single && new Date(single.from).toISOString());
              if (!Number.isFinite(from))
                return setError("Choose a valid local start in " + calendarClock.zone + ".");
              const until = from + entry.minutes * 60000;
              if (until > Date.now()) return setError("The work interval must end before now.");
              next.blocks = [{ from, until }];
              next.at = new Date(from).toISOString();
            }
          }
          if (
            await save({
              action: "time",
              data: next,
              projectId: link.projectId,
              createOnly: record ? undefined : true,
            })
          ) {
            onSaved?.(next);
            close();
          } else if (link.projectId) void link.query.refetch();
        }}
      >
        <label>
          Activity
          <input
            data-focus
            required
            value={entry.title}
            maxLength={120}
            onChange={(e) => set({ ...entry, title: e.target.value })}
          />
        </label>
        <TimeLinks
          value={{ ...entry, project: link.project }}
          change={(links) => {
            if (links.project !== link.project) link.pick(links.project);
            set({ ...entry, ...links });
          }}
        />
        {link.missing && <small>The project was removed. Select another project or save without one.</small>}
        <div className="st-split">
          <label>
            Day
            <input
              type="date"
              min="2000-01-01"
              max={dateKey(Date.now())}
              required
              value={date}
              onChange={(e) => {
                pick(undefined);
                select(e.target.value);
              }}
            />
          </label>
          <label>
            Start time
            <input
              type="time"
              value={start}
              onChange={(e) => {
                pick(undefined);
                clock(e.target.value);
              }}
            />
          </label>
        </div>
        {choices && (
          <label>
            Repeated start time
            <select required value={choice?.at ?? ""} onChange={(e) => pick(Number(e.target.value))}>
              <option value="" disabled>
                Choose first or second
              </option>
              {choices.map(({ at, label, offset }) => (
                <option key={at} value={at}>
                  {label} {start} ({offset})
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Minutes
          <input
            type="number"
            min={1}
            max={1440}
            required
            value={entry.minutes || ""}
            onChange={(e) => set({ ...entry, minutes: +e.target.value })}
          />
        </label>
        <small>
          {record && elapsedMs(record) % 60000 !== 0 && (
            <>
              Measured {logged(elapsedMs(record) / 60000)}. Changing the interval uses the whole minutes
              above.{" "}
            </>
          )}
          {record?.blocks?.length && record.blocks.length > 1
            ? retimed
              ? "Changing the time replaces this session’s intervals."
              : record.blocks.length +
                " active intervals. Keep the day and minutes unchanged to preserve breaks."
            : !start
              ? "Add a start time for overlap checks. Otherwise Atlas records a duration only."
              : "Start time in " + calendarClock.zone + ". Atlas counts overlapping minutes once."}
        </small>
        {changed ? (
          <ErrorLine error="This entry changed or was removed. Close and reopen it before making changes." />
        ) : (
          <FormActions
            busy={busy}
            error={error}
            save="Save entry"
            remove={
              record
                ? async () => {
                    if (await save({ action: "remove", collection: "time", id: record.id })) close();
                  }
                : undefined
            }
          />
        )}
      </SaveForm>
    </Modal>
  );
}
