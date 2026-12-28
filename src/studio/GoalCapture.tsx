import { useState } from "react";
import { usePlanner, useStudio, dayLabel, go } from "./state";
import { goalNumber as fmt } from "./metrics";
import { SaveForm, Modal, ErrorLine } from "./ui";

// An explicit total, or a signed change relative to the most recent known
// value. Freeze the revision while typing so an edit elsewhere cannot be lost.
export function GoalCapture({ close }: { close: () => void }) {
  const { today, prefs } = useStudio();
  const { data, save, error, busy } = usePlanner();
  const goals = data.goals.map((g) => g.data).filter((g) => g.source === "manual" && !g.archived);
  const [id, pick] = useState(goals.find((g) => g.id === prefs.pinGoal)?.id ?? goals[0]?.id);
  const [rev, base] = useState(data.revision);
  const [entry, change] = useState("");
  const [total, mode] = useState(false);
  const goal = goals.find((g) => g.id === id);
  const previous = data.progress
    .filter((p) => p.id === id && p.day <= today)
    .sort((a, b) => b.day.localeCompare(a.day))[0];
  const value = +(Number(entry) + (total ? 0 : (previous?.value ?? 0))).toFixed(9);
  const valid = entry !== "" && Number.isFinite(value) && value >= 0 && value <= 1e12;
  const stale = data.revision !== rev;
  return (
    <Modal title="Record goal progress" close={close} busy={busy}>
      {goal ? (
        <SaveForm busy={busy}
          className="st-stack"
          onSubmit={async (e) => {
            e.preventDefault();
            if (valid && !stale && (await save({ action: "progress", id, day: today, value }, rev))) close();
          }}
        >
          <label>
            Goal
            <select
              value={id}
              onChange={(e) => {
                pick(e.target.value);
                base(data.revision);
                change("");
              }}
            >
              {goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.title}
                </option>
              ))}
            </select>
          </label>
          <p>
            {previous
              ? "Last recorded · " +
                fmt(previous.value) +
                " " +
                goal.unit +
                " on " +
                dayLabel(previous.day, true)
              : "First measurement"}{" "}
            · Target {fmt(goal.target)} {goal.unit}
          </p>
          <label>
            Measurement
            <select
              value={total ? "total" : "change"}
              onChange={(e) => {
                mode(e.target.value === "total");
                change("");
              }}
            >
              <option value="change">Add or subtract</option>
              <option value="total">Set today’s total</option>
            </select>
          </label>
          <label>
            {total ? "New total" : "Change"} ({goal.unit})
            <input
              data-focus
              type="number"
              step="any"
              min={total ? 0 : -(previous?.value ?? 0)}
              max={1e12}
              required
              value={entry}
              onChange={(e) => change(e.target.value)}
            />
          </label>
          {valid && (
            <p role="status">
              Today · {fmt(value)} {goal.unit}
              {previous?.day === today ? " · Replaces today’s measurement" : ""}
            </p>
          )}
          {stale && (
            <div role="alert" className="st-stack">
              <p>Workspace data changed. Check the latest total before saving.</p>
              <button type="button" className="st-link" onClick={() => base(data.revision)}>
                Use current total
              </button>
            </div>
          )}
          <ErrorLine error={error} />
          <footer className="st-actions">
            <button className="st-btn primary" disabled={busy || !valid || stale}>
              {busy ? "Saving…" : "Save measurement"}
            </button>
          </footer>
        </SaveForm>
      ) : (
        <div className="st-stack">
          <p>
            Set up an active goal with manual measurements to record daily changes here. Linked goals update
            from their sources.
          </p>
          <button
            className="st-btn primary"
            onClick={() => {
              close();
              go("goals");
            }}
          >
            Open Goals
          </button>
        </div>
      )}
    </Modal>
  );
}
