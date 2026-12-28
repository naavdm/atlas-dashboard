import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, ListOrdered, Search, Star, X } from "lucide-react";
import { dailyPicks, taskLists, taskBlocks } from "../lib/task-list";
import { calendarClock } from "../lib/zoned";
import { dayLabel, useStudio, useTasks } from "./state";
import { Modal } from "./ui";

export function TopThreeButton({ home = false, disabled }: { home?: boolean; disabled: boolean }) {
  const [open, show] = useState(false);
  return (
    <>
      <button
        type="button"
        className={home ? "top-launch" : "st-link top-launch"}
        aria-label="Today’s Top 3"
        aria-haspopup="dialog"
        title="Today’s Top 3"
        disabled={disabled}
        onClick={() => show(true)}
      >
        <Star size={16} aria-hidden />
        <span>Top 3</span>
      </button>
      {open && <TopThree close={() => show(false)} />}
    </>
  );
}

function TopThree({ close }: { close: () => void }) {
  const { today, timeZone } = useStudio();
  const { data, query, save, busy, error, setError } = useTasks();
  const [draft, setDraft] = useState<{ day: string; revision: number; ids: string[] }>();
  const [term, search] = useState("");
  const [limit, more] = useState(12);
  const day = useMemo(() => taskLists(data.items, null, today).day, [data.items, today]);
  const saved = useMemo(() => dailyPicks(data, today), [data, today]);
  const ids = draft?.ids ?? saved;
  const stale = draft && (draft.revision !== data.revision || draft.day !== today);
  const disabled = busy || !!stale || query.isError;
  const dirty = saved.join() !== ids.join();
  const filtered = day.filter((t) =>
    [t.title, t.project].join(" ").toLowerCase().includes(term.trim().toLowerCase()),
  );
  function update(ids: string[]) {
    setError("");
    setDraft({ ids, day: today, revision: data.revision });
  }
  function toggle(id: string) {
    update(ids.includes(id) ? ids.filter((key) => key !== id) : [...ids, id]);
  }
  function move(i: number, by: number) {
    const next = [...ids];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    update(next);
  }
  async function submit() {
    if (!draft || disabled || !dirty) return;
    if (calendarClock.day(Date.now()) !== today) return setError("The day changed. Reopen Today’s Top 3.");
    if (await save({ action: "topThree", day: today, timeZone, ids }, draft.revision)) close();
  }
  return (
    <Modal title="Today’s Top 3" close={close} busy={busy}>
      <div className="dp-stack dp-plan top-picker">
        <div className="dp-body dp-stack">
          <section className="top-order" aria-label="Priority order">
            <div className="dp-between">
              <strong>
                <ListOrdered size={17} aria-hidden />
                {dayLabel(today)}
              </strong>
              <small role="status">{ids.length} of 3 selected</small>
            </div>
            <div className="top-meter" aria-hidden>
              {[0, 1, 2].map((n) => (
                <i key={n} data-active={n < ids.length} />
              ))}
            </div>
            {!ids.length && <small>Choose up to three tasks to show first on Home today.</small>}
            {!stale &&
              ids.map((id, i) => {
                const task = day.find((t) => t.id === id);
                if (!task) return null;
                return (
                  <div key={id} className="top-line">
                    <span className="top-rank">{i + 1}</span>
                    <span className="dp-label">{task.title}</span>
                    {ids.length > 1 && (
                      <>
                        <button
                          className="st-icon"
                          type="button"
                          disabled={disabled || i === 0}
                          aria-label={"Move up " + task.title}
                          onClick={() => move(i, -1)}
                        >
                          <ArrowUp size={15} />
                        </button>
                        <button
                          className="st-icon"
                          type="button"
                          disabled={disabled || i === ids.length - 1}
                          aria-label={"Move down " + task.title}
                          onClick={() => move(i, 1)}
                        >
                          <ArrowDown size={15} />
                        </button>
                      </>
                    )}
                    <button
                      className="st-icon"
                      type="button"
                      disabled={disabled}
                      aria-label={"Unpin " + task.title}
                      onClick={() => toggle(id)}
                    >
                      <X size={15} />
                    </button>
                  </div>
                );
              })}
          </section>
          <section className="dp-tasks" aria-label="Choose from My Day">
            <div className="dp-between">
              <strong>My Day</strong>
              {ids.length > 0 && (
                <button className="st-link" type="button" disabled={disabled} onClick={() => update([])}>
                  Clear picks
                </button>
              )}
            </div>
            {query.isPending ? (
              <small role="status">Loading tasks…</small>
            ) : query.isError ? (
              <small role="alert">
                Couldn’t load your tasks.{" "}
                <button className="st-link" type="button" onClick={() => void query.refetch()}>
                  Retry
                </button>
              </small>
            ) : !day.length ? (
              <small>Save a task for today in Plan my day, then choose it here.</small>
            ) : (
              <>
                {(day.length > 6 || term) && (
                  <label className="st-search">
                    <Search size={16} aria-hidden />
                    <input
                      type="search"
                      value={term}
                      aria-label="Search My Day"
                      placeholder="Search tasks or projects"
                      onChange={(e) => {
                        search(e.target.value);
                        more(12);
                      }}
                    />
                  </label>
                )}
                {!filtered.length && <small>No matching tasks.</small>}
                <div>
                  {filtered.slice(0, limit).map((t) => {
                    const checked = ids.includes(t.id);
                    const detail = [
                      t.project,
                      taskBlocks(t).find(b => b.day === today)?.from,
                      t.dueDate && (t.dueDate === today ? "Due today" : "Due " + dayLabel(t.dueDate)),
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className="top-option"
                        aria-pressed={checked}
                        disabled={disabled || (!checked && ids.length === 3)}
                        onClick={() => toggle(t.id)}
                      >
                        <span className="dp-label">
                          {t.title}
                          {detail && <small>{detail}</small>}
                        </span>
                        {checked ? <Check size={17} aria-hidden /> : <Star size={16} aria-hidden />}
                      </button>
                    );
                  })}
                </div>
                {filtered.length > limit && (
                  <button type="button" className="st-link" onClick={() => more(limit + 20)}>
                    Show more tasks
                  </button>
                )}
              </>
            )}
          </section>
        </div>
        {stale && !busy ? (
          <small role="alert">
            My Day changed.{" "}
            <button
              className="st-link"
              type="button"
              onClick={() => {
                setDraft(undefined);
                setError("");
              }}
            >
              Reload picks
            </button>
          </small>
        ) : (
          error && <small role="alert">{error}</small>
        )}
        <div className="st-actions">
          <button type="button" className="st-link" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="st-btn primary"
            disabled={!dirty || disabled}
            onClick={() => void submit()}
          >
            {busy ? "Saving…" : "Save priorities"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
