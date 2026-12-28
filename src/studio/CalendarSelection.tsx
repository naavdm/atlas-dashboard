import { useEffect, useRef, useState } from "react";
import { CalendarSearch, Check, ListFilter } from "lucide-react";
import { calendarColors } from "@shared/calendar";
import {
  calendarChoicesReply,
  type CalendarChoicesReply,
  type CalendarPick,
  type CalendarSource,
} from "@shared/calendar-choice";
import type { Config } from "@shared/connections";
import { workspaceRequest } from "../api/workspace";
import { endpoint, useStudio } from "./state";
import { ErrorLine, OutLink, Segments } from "./ui";
import "./calendar-selection.css";

export type CalendarMode = "primary" | "manual" | "list";
export function CalendarSelection({
  config,
  source,
  mode,
  select,
  adding,
  hasPrimary,
  pick,
  choose,
}: {
  config: Config;
  source: CalendarSource;
  mode: CalendarMode;
  select: (mode: CalendarMode) => void;
  adding: boolean;
  hasPrimary: boolean;
  pick?: CalendarPick;
  choose: (pick?: CalendarPick) => void;
}) {
  const google = source === "googleCalendar";
  return (
    <section className="st-stack st-calendar-selection" aria-label="Calendar settings">
      {adding ? (
        <>
          <div className="st-between">
            <strong>Calendar to read</strong>
            {hasPrimary && <small>Primary already linked</small>}
          </div>
          {(!hasPrimary || google) && (
            <Segments<string>
              label="Calendar selection"
              value={mode}
              select={(value) => select(value as CalendarMode)}
              values={{
                ...(!hasPrimary ? { primary: "Primary" } : {}),
                ...(google ? { manual: "Calendar ID" } : {}),
                list: "Choose from list",
              }}
            />
          )}
          {mode === "primary" ? (
            <small>Sign in with the account whose primary calendar you want to see.</small>
          ) : mode === "manual" ? (
            <>
              <label>
                Google Calendar ID
                <input
                  type="password"
                  autoComplete="new-password"
                  spellCheck={false}
                  required
                  maxLength={320}
                  value={pick && "googleId" in pick ? pick.googleId : ""}
                  placeholder="ID from Google settings"
                  onChange={(e) => choose({ googleId: e.target.value })}
                />
              </label>
              <small>
                In Google Calendar settings, select the calendar, then copy its ID under Integrate calendar.
                Use a calendar ID ending in calendar.google.com. Never paste an iCal link or account password.
              </small>
              <OutLink url="https://support.google.com/calendar/answer/44105?hl=en">
                Where to find a calendar ID
              </OutLink>
            </>
          ) : (
            <>
              <small>
                Sign in with the account that can read this calendar. Load its calendars and choose one below.
              </small>
              {google ? (
                <small className="st-warn">
                  Choosing from a list adds calendar.calendarlist.readonly. Calendar ID only needs event
                  access.
                </small>
              ) : (
                <small>Your existing read permission covers the calendar list.</small>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <strong>
            {config.target ? "Selected calendar" : "Primary calendar"} · {config.label}
          </strong>
          <small>
            Use the same account to reconnect. Add a new connection to choose a different calendar.
          </small>
        </>
      )}
      <small>Read only · {google ? "calendar.events.readonly" : "Calendars.ReadBasic"}</small>
    </section>
  );
}

export function CalendarDisplay({
  config,
  change,
  selected,
}: {
  config: Config;
  change: (patch: Partial<Config>) => void;
  selected: boolean;
}) {
  const color = config.calendarColor ?? (config.source === "googleCalendar" ? "mint" : "blue");
  return (
    <>
      <details className="st-calendar-display">
        <summary>Calendar display · {config.calendarVisible === false ? "Hidden" : "Visible"}</summary>
        <label className="st-check">
          <input
            type="checkbox"
            checked={config.calendarVisible !== false}
            onChange={(e) => change({ calendarVisible: e.target.checked })}
          />
          Show events and check for schedule conflicts
        </label>
        <small>Hidden calendars keep their refresh settings. Pause the connection to stop reading it.</small>
        <div className="st-tools" role="group" aria-label="Calendar color">
          {calendarColors.map((c) => (
            <button
              type="button"
              className="st-calendar-color"
              aria-label={"Use " + c}
              aria-pressed={c === color}
              key={c}
              data-color={c}
              onClick={() => change({ calendarColor: c })}
            >
              <span>{c === color && <Check size={14} aria-hidden />}</span>
            </button>
          ))}
        </div>
      </details>

      <details className="st-calendar-display">
        <summary>What Atlas reads and saves</summary>
        <small>
          Up to 2,000 events from the past week through the next 35 days. Event times, titles and locations
          stay in memory. Private events hide titles and locations. Events marked free leave the time
          available.
        </small>
        <small>
          Your display name is saved locally and appears on Home.{" "}
          {selected ? "The selected calendar ID stays in local connection settings." : ""} Choose a neutral
          name on shared screens.
        </small>
      </details>
    </>
  );
}

export function CalendarList({
  source,
  connection,
  token,
  grant,
  pick,
  choose,
}: {
  source: CalendarSource;
  connection: string;
  token?: string;
  grant?: string;
  pick?: CalendarPick;
  choose: (value?: CalendarPick, name?: string) => void;
}) {
  const { workspace } = useStudio();
  const [results, set] = useState<CalendarChoicesReply>();
  const [error, fail] = useState("");
  const [search, filter] = useState("");
  const [busy, wait] = useState(false);
  const marker = useRef(0);
  useEffect(() => {
    // Replies belong to exactly one access method and one sign-in.
    wait(false);
    set(undefined);
    fail("");
    filter("");
    return () => {
      ++marker.current;
    };
  }, [token, grant, source, connection]);
  const ready = !!grant || (!!token && token.trim().length >= 6);
  async function load() {
    if (!ready || busy) return;
    const generation = ++marker.current;
    wait(true);
    fail("");
    set(undefined);
    filter("");
    choose(undefined);
    try {
      const data = await workspaceRequest(
        endpoint("calendar-choices", workspace.id),
        "POST",
        { source, connection, grant, token: token?.trim() },
        17000,
      );
      if (generation === marker.current) set(calendarChoicesReply.parse(data));
    } catch (error) {
      if (generation === marker.current)
        fail(error instanceof Error ? error.message : "Calendar list unavailable.");
    } finally {
      if (generation === marker.current) wait(false);
    }
  }
  const visible =
    results?.entries.filter((e) => e.name.toLowerCase().includes(search.trim().toLowerCase())) ?? [];
  const value = pick && "choice" in pick ? pick.choice : undefined;
  const selected = results?.entries.find((row) => row.choice === value);
  return (
    <section className="st-stack st-calendar-selection" aria-label="Other calendars">
      <div className="st-between">
        <strong>Other calendars</strong>
        <button className="st-btn" disabled={busy || !ready} type="button" onClick={() => void load()}>
          <CalendarSearch size={16} aria-hidden />
          {busy ? "Reading names…" : results ? "Reload list" : "Load calendars"}
        </button>
      </div>
      {!ready ? (
        <small>Sign in above or enter a delegated access token first.</small>
      ) : (
        !results && !busy && <small>Load names only. Check your selection before saving.</small>
      )}
      {error && (
        <>
          <ErrorLine error={error} />
          <small>
            {source === "googleCalendar"
              ? "Check that list access was granted, or use Calendar ID."
              : "Use an account with Calendars.ReadBasic and access to the calendar."}
          </small>
        </>
      )}
      {results && (
        <>
          {results.entries.length > 8 && (
            <label className="st-calendar-search">
              <ListFilter size={16} aria-hidden />
              <input
                aria-label="Filter calendars"
                type="search"
                value={search}
                placeholder="Filter calendars"
                onChange={(e) => filter(e.target.value)}
              />
            </label>
          )}
          {!results.entries.length ? (
            <small role="status">
              No other readable calendars were returned. Check the account and its permissions.
            </small>
          ) : !visible.length ? (
            <small role="status">No matching calendars.</small>
          ) : (
            <div className="st-calendar-offers" role="radiogroup" aria-label="Choose a calendar">
              {visible.map((row) => (
                <label className="st-check" key={row.choice}>
                  <input
                    type="radio"
                    name="atlas-calendar"
                    checked={value === row.choice}
                    disabled={row.connected}
                    onChange={() => choose({ choice: row.choice }, row.name)}
                  />
                  <span>{row.name}</span>
                  {row.connected && <small>Connected</small>}
                </label>
              ))}
            </div>
          )}
          {results.partial && (
            <small className="st-warn">
              Some calendars could not be listed. Up to 250 choices can be shown.
            </small>
          )}
          <small role="status">
            {selected ? "Selected · " + selected.name : "Primary calendars have their own connection."}
          </small>
        </>
      )}
    </section>
  );
}
