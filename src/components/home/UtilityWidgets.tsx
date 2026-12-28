import { useStudio } from "../../studio/state";
import { calendarClock } from "../../lib/zoned";
import { timeBlocks, type TimeBlock } from "@shared/planner";
import { appendBlock, timerBlocks } from "@shared/time-ledger";
import { HomePageLink } from "./HomePageLink";
import { useChoices } from "./widget-options";
import * as React from "react";
import { Clock3, Timer, StickyNote, RotateCcw, Pause, Play } from "lucide-react";

type Scope = { scope: string; onHome?: boolean };
// Keep content outside the layout. Resetting or switching templates only affects placement.
function useLocalValue(key: string) {
  function read() {
    try {
      return { value: localStorage.getItem(key) ?? "", failed: false };
    } catch {
      return { value: "", failed: true };
    }
  }
  const [state, set] = React.useState(read);
  React.useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) set(read());
    }
    window.addEventListener("storage", sync);
    const update = () => set(read());
    if (key.startsWith("atlas.focus:")) window.addEventListener("atlas:focus", update);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("atlas:focus", update);
    };
  }, [key]);
  function save(value: string) {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
      set({ value, failed: false });
      return true;
    } catch {
      set({ value, failed: true });
      return false;
    }
  }
  return { ...state, save };
}

export function QuickNote({ scope, onHome = false }: Scope) {
  const [style] = useChoices("note");
  const note = useLocalValue("atlas.note:" + scope);
  return (
    <section className="home-panel wu-panel" aria-label="Quick note">
      <header className="home-panel-heading">
        <h2>
          <HomePageLink to="notes" enabled={onHome}>
            <StickyNote size={16} /> Quick note
          </HomePageLink>
        </h2>
        <small>{note.value.length} / 2000</small>
      </header>
      <textarea
        data-note-style={style}
        aria-label="Quick note text"
        maxLength={2000}
        value={note.value}
        onChange={(e) => note.save(e.target.value)}
        placeholder="Write something to remember…"
      />
      <small role="status">
        {note.failed ? "Unable to save locally" : note.value ? "Saved locally" : "Stored locally"}
      </small>
    </section>
  );
}

export function LocalClock() {
  const choices = useChoices("clock");
  const [format] = choices;
  const short = choices.includes("date:short");
  const [date, set] = React.useState(() => new Date());
  React.useEffect(() => {
    let timeout: number;
    function tick() {
      const now = new Date();
      set(now);
      timeout = window.setTimeout(tick, 60000 - (now.getTime() % 60000));
    }
    tick();
    return () => window.clearTimeout(timeout);
  }, []);
  return (
    <section className="home-panel wu-panel" aria-label="Local clock">
      <header className="home-panel-heading">
        <h2>
          <Clock3 size={16} />
          Local clock
        </h2>
        {!choices.includes("zone:off") && (
          <small>
            {
              new Intl.DateTimeFormat(undefined, { timeZone: calendarClock.zone, timeZoneName: "short" })
                .formatToParts(date)
                .find((part) => part.type === "timeZoneName")?.value
            }
          </small>
        )}
      </header>
      <div className="wu-center">
        <time dateTime={date.toISOString()}>
          {date.toLocaleTimeString(undefined, {
            timeZone: calendarClock.zone,
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: format === "local" ? undefined : format === "12" ? "h12" : "h23",
          })}
        </time>
        {!choices.includes("date:off") && (
          <span>
            {date.toLocaleDateString(undefined, {
              timeZone: calendarClock.zone,
              weekday: short ? "short" : "long",
              month: short ? "short" : "long",
              day: "numeric",
            })}
          </span>
        )}
      </div>
    </section>
  );
}

const minutes = [15, 25, 45];
type Session = {
  id?: string;
  duration: number;
  remaining: number;
  until: number | null;
  blocks?: TimeBlock[];
};
function fresh(duration = 25): Session {
  return { duration, remaining: duration * 60000, until: null };
}
export function parseSession(value: string): Session {
  if (!value) return fresh();
  try {
    const data = JSON.parse(value);
    if (
      minutes.includes(data.duration) &&
      Number.isFinite(data.remaining) &&
      data.remaining >= 0 &&
      data.remaining <= data.duration * 60000 &&
      (data.until === null || Number.isFinite(data.until)) &&
      (!data.blocks || timeBlocks.safeParse(data.blocks).success)
    )
      return data;
  } catch {
    /* Ignore incomplete browser storage. */
  }
  return fresh();
}
export function timeLeft(session: Session, now: number) {
  return session.until === null
    ? session.remaining
    : Math.max(0, Math.min(session.remaining, session.until - now));
}
function focusBlocks(session: Session, now: number) {
  if (!session.until) return session.blocks;
  const prior = session.blocks ?? (session.remaining === session.duration * 60000 ? [] : undefined);
  return appendBlock(prior, session.until - session.remaining, Math.min(now, session.until));
}
export function completedBlocks(session: Session) {
  return timerBlocks(focusBlocks(session, session.until ?? 0), session.duration * 60000);
}
export function FocusTimer({ scope, onHome = false }: Scope) {
  const { masked } = useStudio();
  const key = "atlas.focus:" + scope;
  const stored = useLocalValue(key);
  const [notice, notify] = React.useState("");
  React.useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => notify(""), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const duration = Number(useChoices("focus")[0]);
  const session = React.useMemo(
    () => (!stored.value && duration ? fresh(duration) : parseSession(stored.value)),
    [stored.value, duration],
  );
  const [now, setNow] = React.useState(Date.now);
  const remaining = timeLeft(session, now);
  const seconds = Math.ceil(remaining / 1000);
  const running = session.until !== null && seconds > 0;
  React.useEffect(() => {
    setNow(Date.now());
    if (!running || masked) return;
    let timer: number | undefined;
    function tick() {
      window.clearInterval(timer);
      if (!document.hidden) {
        setNow(Date.now());
        timer = window.setInterval(() => setNow(Date.now()), 1000);
      }
    }
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [running, session, masked]);
  function save(next: Session) {
    try {
      if (!stored.failed && (localStorage.getItem(key) ?? "") !== stored.value) {
        window.dispatchEvent(new Event("atlas:focus"));
        notify("This timer changed in another tab. Check it before trying again.");
        return;
      }
    } catch {
      // The write below reports storage failures.
    }
    // Let the ledger protect a completed session during a delayed or
    // failed save. A reset would otherwise erase both the timer and Retry.
    if (
      session.id &&
      session.id !== next.id &&
      session.until &&
      session.until <= Date.now() &&
      !window.dispatchEvent(new Event("atlas:focus-check", { cancelable: true }))
    ) {
      notify("Wait for logging or retry. Turn off focus logging in Time to skip this session.");
      return;
    }
    notify("");
    setNow(Date.now());
    if (stored.save(JSON.stringify(next))) window.dispatchEvent(new Event("atlas:focus"));
  }
  function toggle() {
    const t = Date.now();
    const left = timeLeft(session, t);
    if (running && left) save({ ...session, remaining: left, until: null, blocks: focusBlocks(session, t) });
    else {
      const duration = left || session.duration * 60000;
      save({
        ...session,
        id: left && session.id ? session.id : crypto.randomUUID(),
        blocks: left && session.id ? session.blocks : [],
        remaining: duration,
        until: t + duration,
      });
    }
  }
  return (
    <section className="home-panel wu-panel" aria-label="Focus timer">
      <header className="home-panel-heading">
        <h2>
          <HomePageLink to="time" enabled={onHome}>
            <Timer size={16} /> Focus timer
          </HomePageLink>
        </h2>
        <select
          aria-label="Session length"
          disabled={running}
          value={session.duration}
          onChange={(e) => save(fresh(Number(e.target.value)))}
        >
          {minutes.map((n) => (
            <option key={n} value={n}>
              {n} min
            </option>
          ))}
        </select>
      </header>
      <div className="wu-center">
        <span role="timer">
          {String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}
        </span>
        <progress
          aria-label="Focus progress"
          value={session.duration * 60000 - remaining}
          max={session.duration * 60000}
        />
        <div className="wu-controls">
          <button type="button" onClick={toggle}>
            {running ? <Pause size={15} /> : <Play size={15} />}
            {running
              ? "Pause"
              : !seconds
                ? "Start again"
                : remaining === session.duration * 60000
                  ? "Start"
                  : "Resume"}
          </button>
          <button
            type="button"
            title="Reset timer"
            aria-label="Reset timer"
            onClick={() => save(fresh(duration || session.duration))}
          >
            <RotateCcw size={15} />
          </button>
        </div>
      </div>
      <small role="status">
        {stored.failed ? "Unable to save this timer" : notice || (!seconds ? "Session complete" : "")}
      </small>
    </section>
  );
}
