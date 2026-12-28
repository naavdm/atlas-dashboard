import { useEffect, useRef, useState } from "react";
import type { Point } from "@shared/recovery";
import { counted } from "@shared/wording";
import { pointReadings } from "./backup-file";
import { dateStamp, useAction } from "./state";
import { ErrorLine, Modal, SaveForm } from "./ui";

// Browsing Settings shouldn't open a device's health history. Only inspect
// this workspace's point IDs, on explicit request. No measurements leave IDB
// except during the local check itself or a separately approved restoration.
export function RecoveryReadings({ points, close }: { points: Point[]; close: () => void }) {
  const [scope] = useState(() => points);
  const [report, setReport] = useState<Awaited<ReturnType<typeof pointReadings>>>();
  const [target, select] = useState("");
  const [approved, allow] = useState(false);
  const [notice, tell] = useState("");
  const control = useRef<HTMLSelectElement>(null);
  const { busy, error, run } = useAction();
  const review = () =>
    run(async () => {
      const result = await pointReadings(scope.map((p) => p.id));
      setReport(result);
    });
  useEffect(() => {
    void review();
  }, []);
  const eligible = new Set(report?.withReadings);
  const list = scope.filter((p) => eligible.has(p.id));
  const affected = target === "all" ? list : list.filter((p) => p.id === target);
  const remove = () =>
    run(async () => {
      if (!approved || !affected.length || !report) return;
      const ids = affected.map((p) => p.id);
      const results = await pointReadings(ids, true);
      const removed = results.withReadings.length;
      const rest = list.filter((p) => !ids.includes(p.id));
      setReport({ withReadings: rest.map((p) => p.id), invalid: report.invalid + results.invalid });
      tell(
        removed
          ? "Readings removed from " + counted(removed, "recovery point") + " on this device."
          : "No saved readings were removed. The selected copies changed or are unavailable.",
      );
      allow(false);
      select("");
      requestAnimationFrame(() => control.current?.focus());
    });
  return (
    <Modal title="Readings in recovery points" close={close} busy={busy}>
      <SaveForm
        busy={busy}
        className="st-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void remove();
        }}
      >
        <p>
          These are separate copies in this browser for the current workspace. Removing them keeps your
          current Digital Twin, settings, Quick note and workspace backups intact.
        </p>
        <ErrorLine error={error} />
        {!report &&
          (error ? (
            <button className="st-btn" type="button" onClick={() => void review()}>
              Check again
            </button>
          ) : (
            <p role="status">Checking this device…</p>
          ))}
        {notice && <p role="status">{notice}</p>}
        {!!report?.invalid && (
          <small className="st-warn">
            {counted(report.invalid, "device record")} could not be checked. Unreadable records are unchanged.
          </small>
        )}
        {report && !list.length && !notice && (
          <p role="status">No saved readings found in the available recovery points.</p>
        )}
        {list.length > 0 && (
          <>
            <label>
              Remove readings from
              <select
                ref={control}
                required
                value={target}
                onChange={(e) => {
                  select(e.target.value);
                  allow(false);
                  tell("");
                }}
              >
                <option value="">Choose a recovery point</option>
                {list.length > 1 && <option value="all">All {list.length} points with readings</option>}
                {list.map((p, i) => (
                  <option key={p.id} value={p.id}>
                    {i + 1}. {p.label} · {dateStamp(p.at)}
                  </option>
                ))}
              </select>
            </label>
            {affected.length > 0 && (
              <>
                <p className="st-warn">
                  Remove saved readings and their history from{" "}
                  {affected.length === 1
                    ? "“" + affected[0].label + "”"
                    : "all " + affected.length + " selected points"}
                  ? This cannot be undone.
                </p>
                <label className="st-check">
                  <input
                    type="checkbox"
                    required
                    checked={approved}
                    onChange={(e) => allow(e.target.checked)}
                  />
                  Remove only these saved readings
                </label>
              </>
            )}
          </>
        )}
        <small>Exported files, other devices and original data sources are unchanged.</small>
        <footer className="st-actions">
          <button type="button" className="st-btn" onClick={close}>
            Done
          </button>
          {affected.length > 0 && (
            <button type="submit" className="st-btn danger" disabled={!approved || busy}>
              {busy ? "Removing…" : "Remove readings"}
            </button>
          )}
        </footer>
      </SaveForm>
    </Modal>
  );
}
