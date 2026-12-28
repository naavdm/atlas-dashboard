import type { Todo } from "@shared/todos";
import { useEffect, useState } from "react";
import { Pause, Play, Square, Timer } from "lucide-react";
import { z } from "zod";
import { timeBlocks } from "@shared/planner";
import { appendBlock, elapsedMs, timeWasRemoved, timerBlocks } from "@shared/time-ledger";
import { TimeLinks, useTimeProject, type TimeContext } from "./TimeLinks";
import { usePlanner, useStudio, useTodoData } from "./state";
import { SaveForm, ErrorLine, FormActions, Modal, Panel } from "./ui";
import { Card } from "./Card";
import { useChoices } from "../components/home/widget-options";
import { duration } from "./feed";

const session = z
  .object({
    id: z.string().uuid(),
    revision: z.string().uuid(),
    start: z.number().nonnegative().nullable(),
    elapsed: z.number().nonnegative(),
    title: z.string().max(120),
    project: z.string().max(48),
    projectId: z.string().uuid().optional(),
    category: z.string().max(48).optional(),
    taskId: z.string().uuid().optional(),
    goalId: z.string().uuid().optional(),
    routineId: z.string().uuid().optional(),
    blocks: timeBlocks.optional(),
  })
  .strict();
type Session = z.infer<typeof session>;
const passed = (s: Session, now: number) => s.elapsed + (s.start ? Math.max(0, now - s.start) : 0);
function pause(s: Session, now: number): Session {
  const blocks = s.start ? appendBlock(s.blocks ?? (s.elapsed ? undefined : []), s.start, now) : s.blocks;
  return { ...s, elapsed: passed(s, now), start: null, blocks };
}
function read(key: string): Session | null {
  const v = localStorage.getItem(key);
  if (!v) return null;
  return session.parse(JSON.parse(v));
}
function text(ms: number) {
  const n = Math.floor(ms / 1000);
  return [Math.floor(n / 3600), Math.floor((n % 3600) / 60), n % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}

function Start({
  begin,
  initial,
  close,
  error,
}: {
  initial?: TimeContext;
  begin: (entry: TimeContext & { projectId?: string }) => Promise<void>;
  close: () => void;
  error: string;
}) {
  const [entry, set] = useState<TimeContext>(initial ?? { title: "", project: "" });
  const link = useTimeProject(entry.project);
  return (
    <Modal title="Start tracking time" close={close}>
      <form
        className="st-stack"
        onSubmit={(e) => {
          e.preventDefault();
          const project = link.project.trim();
          void begin({
            ...entry,
            title: entry.title.trim(),
            project,
            projectId: link.projectId,
          });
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
            set(links);
          }}
          free
        />
        {link.missing && <small>The project was removed. Select another project or start without one.</small>}
        <small>
          Time keeps running on this device until you pause or finish. You can check the minutes before
          saving.
        </small>
        <FormActions busy={!link.query.data} error={error} save="Start" />
      </form>
    </Modal>
  );
}
type CommitTime = () => Promise<boolean>;
function Finish({
  s,
  close,
  finish,
  error,
}: {
  s: Session;
  close: () => void;
  finish: (save?: CommitTime) => Promise<boolean>;
  error: string;
}) {
  const { data, save, busy, error: message } = usePlanner();
  const q = useTodoData();
  const recorded = s.elapsed > 0 ? Math.max(1, Math.round(s.elapsed / 60000)) : 0;
  const [minutes, set] = useState(recorded);
  const [at] = useState(() => new Date(s.blocks?.at(-1)?.until ?? Date.now()).toISOString());
  const blocks = minutes === recorded ? timerBlocks(s.blocks, s.elapsed) : undefined;
  const durationMs =
    !blocks &&
    minutes === recorded &&
    Number.isSafeInteger(s.elapsed) &&
    s.elapsed > 0 &&
    s.elapsed <= 86_400_000
      ? s.elapsed
      : undefined;
  const linked = s.projectId ? q.data?.projects?.find((p) => p.id === s.projectId) : undefined;
  const missing = !!s.projectId && !!q.data && !linked;
  const project = linked?.name ?? (missing ? "" : s.project);
  const prior = data.time.find((r) => r.data.id === s.id)?.data;
  const existing = prior?.kind === "timer" ? prior : undefined;
  const collision = !!prior && !existing;
  const removed = !prior && timeWasRemoved(data, s.id);
  const same =
    existing &&
    elapsedMs(existing) === (durationMs ?? (blocks ? s.elapsed : minutes * 60000)) &&
    JSON.stringify(existing.blocks) === JSON.stringify(blocks);

  async function log() {
    // An ambiguous prior response may have left a saved row AND a local
    // session. Never clear a changed session without an explicit decision.
    if (same) return true;
    if (existing)
      return save({
        action: "time",
        data: { ...existing, at: blocks ? at : existing.at, minutes, blocks, durationMs },
      });
    const ok = await save({
      action: "time",
      createOnly: removed ? undefined : true,
      projectId: missing ? undefined : s.projectId,
      data: {
        id: s.id,
        kind: "timer",
        title: s.title,
        at,
        project,
        category: s.category,
        taskId: s.taskId,
        goalId: s.goalId,
        routineId: s.routineId,
        blocks,
        durationMs,
        minutes,
      },
    });
    if (!ok && s.projectId) void q.refetch();
    return ok;
  }
  return (
    <Modal title="Review tracked time" busy={busy} close={close}>
      <SaveForm
        busy={busy}
        className="st-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (collision) return close();
          await finish(log);
        }}
      >
        <strong>
          {s.title} · {text(s.elapsed)}
        </strong>
        <label>
          Minutes to log
          <input
            required
            type="number"
            step={1}
            min={1}
            max={1440}
            disabled={collision}
            value={minutes || ""}
            onChange={(e) => set(+e.target.value)}
          />
        </label>
        <small>
          {!existing && missing && "The project was removed. Time will be logged without a project. "}
          {!existing && project && project + " · "}
          {durationMs && "Totals use the exact time tracked unless you change the minutes. "}
          {blocks
            ? "Paused intervals are excluded. Totals use the exact time tracked unless you change the minutes."
            : "Only a duration is available. Atlas can’t check these minutes for overlap."}
        </small>
        {same ? (
          <small role="status">This time is already logged. The saved entry will stay unchanged.</small>
        ) : existing ? (
          <label className="st-check">
            <input key={JSON.stringify([existing, minutes])} type="checkbox" required />
            Replace the saved time ({text(elapsedMs(existing))}) and its intervals. Keep the saved title and
            links.
          </label>
        ) : removed ? (
          <label className="st-check">
            <input key={minutes} type="checkbox" required />
            Restore this deleted entry using the timer details above.
          </label>
        ) : collision ? (
          <small role="alert">
            Another entry uses this ID. Log your time manually or discard this timer.
          </small>
        ) : null}
        <FormActions
          busy={busy}
          error={error || message}
          save={
            same
              ? "Done"
              : existing
                ? "Update logged time"
                : removed
                  ? "Restore time"
                  : collision
                    ? "Keep timer"
                    : "Log tracked time"
          }
          message="Discard this local timer? Saved entries will stay unchanged."
          remove={() => void finish()}
        />
      </SaveForm>
    </Modal>
  );
}
export function TaskTimerButton({
  task,
  disabled,
  className,
}: {
  task: Todo;
  disabled: boolean;
  className: string;
}) {
  const [open, show] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={disabled}
        aria-label={"Track time for " + task.title}
        aria-haspopup="dialog"
        title="Open task timer"
        onClick={() => show(true)}
      >
        <Timer size={16} aria-hidden />
      </button>
      {open && (
        <Stopwatch
          dismiss={() => show(false)}
          initial={{
            taskId: task.id,
            title: task.title.slice(0, 120),
            project: task.project,
            goalId: task.meta?.goal ?? undefined,
          }}
        />
      )}
    </>
  );
}

export function Stopwatch({
  widget = false,
  initial,
  dismiss,
}: {
  widget?: boolean;
  initial?: TimeContext;
  dismiss?: () => void;
}) {
  const { workspace, masked } = useStudio();
  const key = "atlas.elapsed:" + workspace.id;
  const [s, set] = useState<Session | null>(null);
  const [ready, loaded] = useState(false);
  const [clock, update] = useState(Date.now);
  const [message, warn] = useState("");
  const [dialog, open] = useState<"new" | "finish">();
  const choices = useChoices("stopwatch");
  const compact = choices[0] === "minutes" && widget;
  useEffect(() => {
    function refresh() {
      try {
        set(read(key));
        update(Date.now());
      } catch {
        warn("Could not read the stopwatch on this device.");
      }
    }
    function onChange(e: StorageEvent) {
      if (!e.key || e.key === key) {
        refresh();
        open(undefined);
        warn("");
      }
    }
    refresh();
    loaded(true);
    window.addEventListener("storage", onChange);
    window.addEventListener("atlas:elapsed", refresh);
    return () => {
      window.removeEventListener("storage", onChange);
      window.removeEventListener("atlas:elapsed", refresh);
    };
  }, [key]);
  useEffect(() => {
    if (!s?.start || masked) return;
    const tick = () => {
      if (!document.hidden) update(Date.now());
    };
    tick();
    const timer = setInterval(tick, compact ? 15000 : 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [s?.start, compact, masked]);
  async function write(next: Session | null, save?: CommitTime) {
    function currentVersion() {
      const current = read(key);
      if (current?.revision !== s?.revision) {
        set(current);
        open(undefined);
        warn("The timer changed in another tab.");
        return false;
      }
      return true;
    }
    // Keep the tab lock through the request and receipt, not just the local
    // clear. Recheck after awaiting even on browsers without Web Locks.
    const commit = async () => {
      if (!currentVersion()) return false;
      if (save && (!(await save()) || !currentVersion())) return false;
      if (next) localStorage.setItem(key, JSON.stringify({ ...next, revision: crypto.randomUUID() }));
      else localStorage.removeItem(key);
      window.dispatchEvent(new Event("atlas:elapsed"));
      open(undefined);
      warn("");
      return true;
    };
    try {
      if (!navigator.locks) return await commit();
      return await navigator.locks.request(key, { ifAvailable: true }, (lock) => {
        if (lock) return commit();
        warn("Another tab is saving the stopwatch. Wait for it to finish.");
        return false;
      });
    } catch {
      warn("Enable device storage to use the stopwatch.");
      return false;
    }
  }
  async function review() {
    if (!s || (s.start && !(await write(pause(s, Date.now()))))) return;
    open("finish");
  }
  async function begin(entry: TimeContext & { projectId?: string }) {
    if (!entry.title) return warn("Name this activity.");
    await write({
      id: crypto.randomUUID(),
      revision: crypto.randomUUID(),
      elapsed: 0,
      start: Date.now(),
      ...entry,
      blocks: [],
    });
  }
  // Mount a single stopwatch only when requested. An existing timer always
  // takes precedence, including a paused one owned by a different task.
  if (dismiss && !ready) return null;
  if (dismiss && !s) return <Start initial={initial} error={message} close={dismiss} begin={begin} />;
  const controls = (
    <div className="st-stack">
      {s ? (
        <>
          <div className="ac-highlight">
            <b>{compact ? duration(passed(s, clock) / 1000) : text(passed(s, clock))}</b>
            {s.start ? "Running" : "Paused"}
          </div>
          {(!widget || !choices.includes("names:off")) && <strong>{s.title}</strong>}
          <div className="st-tools">
            <button
              className="st-btn"
              onClick={() => void write(s.start ? pause(s, Date.now()) : { ...s, start: Date.now() })}
            >
              {s.start ? (
                <>
                  <Pause size={15} />
                  Pause tracking
                </>
              ) : (
                <>
                  <Play size={15} />
                  Resume tracking
                </>
              )}
            </button>
            <button className="st-btn" onClick={() => void review()}>
              <Square size={13} />
              Finish
            </button>
          </div>
        </>
      ) : (
        <button className="st-btn" onClick={() => open("new")}>
          <Play size={15} />
          Start stopwatch
        </button>
      )}
      {!dialog && <ErrorLine error={message} />}
      {dialog === "new" && (
        <Start initial={initial} error={message} close={() => open(undefined)} begin={begin} />
      )}
      {dialog === "finish" && s && (
        <Finish
          s={s}
          error={message}
          close={() => open(undefined)}
          finish={async (save) => {
            const ok = await write(null, save);
            if (ok) dismiss?.();
            return ok;
          }}
        />
      )}
    </div>
  );
  if (dismiss)
    return (
      <Modal title="Stopwatch" close={dismiss}>
        {s?.taskId !== initial?.taskId && <p>Finish the current activity before starting another.</p>}
        {controls}
      </Modal>
    );
  return widget ? (
    <Card id="stopwatch" page="time">
      {controls}
    </Card>
  ) : (
    <Panel title="Stopwatch" icon={Timer}>
      {controls}
    </Panel>
  );
}
