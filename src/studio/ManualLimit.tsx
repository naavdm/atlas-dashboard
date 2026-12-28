import { usePlannerDraft } from "./DraftGuard";
import { useState } from "react";
import {
  allowance,
  allowanceLimit,
  allowancePeriods,
  validReset,
  withEntry,
  type Allowance,
  type Entry,
} from "@shared/allowance";
import { credentialText, credentialWarning } from "@shared/credential-text";
import { calendarClock as clock } from "../lib/zoned";
import { usePlanner } from "./state";
import { SaveForm, FormActions, Modal } from "./ui";

export type ManualDraft = { record?: Allowance; edit?: Entry };
export function ManualLimit({
  draft: { record, edit },
  close,
  saved,
}: {
  draft: ManualDraft;
  close: () => void;
  saved: (id: string) => void;
}) {
  const { data, save, busy, error, setError } = usePlanner();
  const { revision, conflict } = usePlannerDraft(data, "allowances", record, close, () => setError(""));
  const [id] = useState(() => record?.id ?? crypto.randomUUID());
  const [title, name] = useState(record?.title ?? "");
  const [period, choosePeriod] = useState<Allowance["period"]>(record?.period ?? "week");
  const [remaining, change] = useState(edit?.remaining.toString() ?? "");
  const [at, select] = useState(edit ? clock.input(edit.at) : "");
  const [keep, remember] = useState(record?.keep ?? false);
  const [confirmed, confirm] = useState(false);
  const before = record?.points ?? [];
  const prior = edit ?? before.at(-1);
  const [reset, when] = useState(
    prior?.reset && (edit || prior.reset > Date.now()) ? clock.input(prior.reset) : "",
  );
  const clearing = !keep && record?.keep && before.length > 1;
  const heading = edit ? "Correct reading" : record ? "Log allowance" : "Add manual allowance";
  async function submit() {
    if (conflict || busy) return;
    if (credentialText(title)) return setError(credentialWarning);
    if (!title.trim()) return setError("Enter a plan or provider name.");
    const now = Date.now();
    const stamp = at ? clock.instant(at, edit ? new Date(edit.at).toISOString() : undefined) : now;
    const boundary = reset
      ? clock.instant(reset, prior?.reset ? new Date(prior.reset).toISOString() : undefined)
      : undefined;
    if (!Number.isFinite(stamp) || stamp > now)
      return setError("Choose an existing measurement time up to now.");
    if (!edit && prior && prior.at >= stamp)
      return setError("Choose a later time or correct the earlier reading from history.");
    if (before.some((p) => p.at === stamp && p.at !== edit?.at))
      return setError("A reading at this time already exists.");
    if (!remaining.trim() || !Number.isFinite(+remaining) || +remaining < 0 || +remaining > 100)
      return setError("Enter a percentage from 0 to 100.");
    const next = { at: stamp, remaining: +remaining, reset: boundary };
    if (!validReset(period, next))
      return setError(
        "The reset must follow the measurement and fit this period. Choose Other for a custom window.",
      );
    if (clearing && !confirmed) return setError("Confirm that you want to replace the saved history.");
    const value = allowance.safeParse({
      id,
      title,
      period,
      keep,
      points: withEntry(before, next, keep, edit?.at),
    });
    if (!value.success) return setError("Check this allowance and its dates.");
    if (await save({ action: "allowances", data: value.data }, revision)) saved(id);
  }
  return (
    <Modal title={heading} busy={busy} close={close}>
      <SaveForm busy={busy}
        className="st-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {record && !edit ? (
          <strong>
            {record.title} · {allowancePeriods[record.period]}
          </strong>
        ) : (
          <div className="st-fields">
            <label>
              Plan or provider
              <input
                data-focus
                required
                maxLength={48}
                placeholder="e.g. Team plan"
                value={title}
                onChange={(e) => name(e.target.value)}
              />
            </label>
            <label>
              Period
              <select
                value={period}
                disabled={!!record}
                onChange={(e) => choosePeriod(e.target.value as Allowance["period"])}
              >
                {Object.entries(allowancePeriods).map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        <label>
          Remaining (%)
          <input
            type="number"
            step="0.01"
            min="0"
            max="100"
            required
            data-focus={record && !edit ? "" : undefined}
            value={remaining}
            onChange={(e) => change(e.target.value)}
            placeholder="0–100"
          />
        </label>
        <div className="st-fields">
          <label>
            Measured at
            <input
              type="datetime-local"
              value={at}
              required={!!edit}
              onChange={(e) => select(e.target.value)}
            />
          </label>
          <label>
            Resets at
            <input type="datetime-local" value={reset} onChange={(e) => when(e.target.value)} />
          </label>
        </div>
        <small>
          {clock.zone} · {edit ? "" : "Leave the measurement blank to record it now. "}Leave reset blank if
          unknown.
        </small>
        <label className="st-check">
          <input
            type="checkbox"
            checked={keep}
            onChange={(e) => {
              remember(e.target.checked);
              confirm(false);
            }}
          />
          Keep up to {allowanceLimit} readings
        </label>
        {clearing && (
          <label className="st-check">
            <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
            Replace all previous readings with this one
          </label>
        )}
        <small>
          Saved with your local workspace and its backups. These entries never change a provider reading, a
          bill or a token total.
        </small>
        {conflict ?? (
          <FormActions
            busy={busy}
            error={error}
            save={edit ? "Save correction" : "Save reading"}
            message="Delete this manual allowance and its readings?"
            remove={
              record
                ? async () => {
                    if (await save({ action: "remove", collection: "allowances", id }, revision)) close();
                  }
                : undefined
            }
          />
        )}
      </SaveForm>
    </Modal>
  );
}
