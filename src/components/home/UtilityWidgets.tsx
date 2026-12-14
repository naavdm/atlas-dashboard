import { useChoices } from "./widget-options";
import * as React from "react";
import { Clock3, Timer, StickyNote, RotateCcw, Pause, Play } from "lucide-react";

type Scope = { scope: string };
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
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  function save(value: string) {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
      set({ value, failed: false });
    } catch {
      set({ value, failed: true });
    }
  }
  return { ...state, save };
}

export function QuickNote({ scope }: Scope) {
  const [style] = useChoices("note");
  const note = useLocalValue("atlas.note:" + scope);
  return (
    <section className="home-panel wu-panel" aria-label="Quick note">
      <header className="home-panel-heading">
        <h2>
          <StickyNote size={16} />
          Quick note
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
        {note.failed
          ? "Unable to save in this browser"
          : note.value
            ? "Saved in this browser"
            : "Stored in this browser"}
      </small>
    </section>
  );
}

export function LocalClock() {
  const [format] = useChoices("clock");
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
        <small>
          {
            new Intl.DateTimeFormat(undefined, { timeZoneName: "short" })
              .formatToParts(date)
              .find((part) => part.type === "timeZoneName")?.value
          }
        </small>
      </header>
      <div className="wu-center">
        <time dateTime={date.toISOString()}>
          {date.toLocaleTimeString(undefined, {
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: format === "local" ? undefined : format === "12" ? "h12" : "h23",
          })}
        </time>
        <span>{date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</span>
      </div>
    </section>
  );
}

const minutes = [15, 25, 45];
type Session = { duration: number; remaining: number; until: number | null };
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
      (data.until === null || Number.isFinite(data.until))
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
export function FocusTimer({ scope }: Scope) {
  const stored = useLocalValue("atlas.focus:" + scope);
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
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running, session]);
  function save(next: Session) {
    setNow(Date.now());
    stored.save(JSON.stringify(next));
  }
  function toggle() {
    const t = Date.now();
    const left = timeLeft(session, t);
    if (running) save({ ...session, remaining: left, until: null });
    else {
      const duration = left || session.duration * 60000;
      save({ ...session, remaining: duration, until: t + duration });
    }
  }
  return (
    <section className="home-panel wu-panel" aria-label="Focus timer">
      <header className="home-panel-heading">
        <h2>
          <Timer size={16} />
          Focus timer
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
        {stored.failed ? "Unable to save this timer" : !seconds ? "Session complete" : ""}
      </small>
    </section>
  );
}
