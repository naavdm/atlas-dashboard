import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Layers } from "lucide-react";
import { describeStanding, equivalent, requestedStanding } from "../shared/project-focus";
import { activeJob, type Snapshot, type Command, type FocusChange } from "./contracts";

type Props = {
  s: Snapshot;
  workspace: string;
  remote: boolean;
  write: (command: Command) => Promise<Snapshot>;
  requested: number;
};
type Item = Props & { row: FocusChange };
// The standalone paired browser intentionally has no host query cache.
// Only mount the controls and invalidate tracker data on the host.
function HostReview({ s, row, workspace, write, unavailable }: Item & { unavailable: boolean }) {
  const client = useQueryClient();
  const [waiting, busy] = useState(false),
    [remove, confirm] = useState(false);
  const draft = row.state === "draft";
  const save = async (command: Command) => {
    busy(true);
    try {
      await write(command);
      confirm(false);
    } catch {
      /* The assistant displays failures and refreshes the journal. */
    } finally {
      if (command.type !== "dismissFocus") {
        for (const kind of ["todos", "activity"])
          void client.invalidateQueries({ queryKey: ["atlas-home", kind, workspace] });
      }
      busy(false);
    }
  };
  const applyLabel =
    row.choice === "pause" ? "Pause project" : row.choice === "resume" ? "Resume project" : "Apply priority";
  return (
    <div className="aa-row">
      {remove ? (
        <>
          <button disabled={waiting} onClick={() => confirm(false)}>
            Keep
          </button>
          <button
            disabled={waiting}
            onClick={() => void save({ type: "dismissFocus", id: row.id, state: row.state })}
          >
            {draft ? "Confirm discard" : "Remove receipt only"}
          </button>
        </>
      ) : (
        <>
          {draft && (
            <button
              className="aa-save-task"
              disabled={waiting || unavailable}
              onClick={() =>
                void save({
                  type: "applyFocus",
                  id: row.id,
                  project: row.project,
                  choice: row.choice,
                  tracker: s.brief.revision,
                })
              }
            >
              {applyLabel}
            </button>
          )}
          {row.state === "checking" && (
            <button disabled={waiting} onClick={() => void save({ type: "checkFocus", id: row.id })}>
              Check original save
            </button>
          )}
          <button disabled={waiting} onClick={() => confirm(true)}>
            {draft ? "Discard change" : "Dismiss receipt"}
          </button>
        </>
      )}
    </div>
  );
}
function Change(props: Item) {
  const { s, row, remote } = props;
  const project = s.brief.projects.find((p) => p.key === row.project && p.name === row.name);
  const stale = !project || project.value === 100 || !equivalent(project, row);
  const running = row.choice === "pause" && s.jobs.some((j) => j.project === row.project && activeJob(j));
  const to = requestedStanding(row, row.choice);
  const draft = row.state === "draft";
  return (
    <article data-atlas-review={"focus-" + row.id} tabIndex={-1}>
      <div className="aa-kicker">
        {draft ? "Proposed" : row.state === "checking" ? "Needs verification" : "Saved to Projects"}
      </div>
      <strong>{row.name}</strong>
      <div className="aa-focus-transition">
        <div>
          <small>{draft && !stale ? "Current" : "Before"}</small>
          {describeStanding(row)}
        </div>
        <div>
          <small>{row.state === "saved" ? "Saved" : "Requested"}</small>
          {to ? describeStanding(to) : "Unavailable"}
        </div>
      </div>
      <small>
        {row.savedAt ? "Confirmed" : "Requested"}{" "}
        {new Date(row.savedAt ?? row.at).toLocaleString([], {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })}
      </small>
      {draft &&
        (stale || !to ? (
          <p>The original details changed. Discard this proposal and check Projects.</p>
        ) : running ? (
          <p>Finish or verify the open work before pausing this project.</p>
        ) : row.choice === "pause" ? (
          <p>
            Pauses this project in Projects and skips it during automatic Atlas chat checks. Other automations
            and existing tasks stay in place.
          </p>
        ) : row.choice === "resume" ? (
          <p>
            Sets the project to In progress. Previously permitted Atlas chat checks can resume. No new access
            is granted.
          </p>
        ) : (
          <p>Changes priority in Projects. Tracking and permissions stay as they are.</p>
        ))}
      {row.state === "checking" && (
        <p>The original save is unconfirmed. Checking the receipt never repeats it.</p>
      )}
      {row.state === "saved" && (!project || !to || !equivalent(project, to)) && (
        <p>This is a past change. Check Projects for the current details.</p>
      )}
      {!remote && <HostReview {...props} unavailable={stale || running || !to} />}
    </article>
  );
}
export function ProjectFocus(props: Props) {
  const { s, remote, requested } = props;
  const ref = useRef<HTMLDetailsElement>(null);
  const rows = s.focusChanges ?? [];
  const pending = rows.filter((r) => r.state !== "saved");
  const saved = rows.filter((r) => r.state === "saved").sort((a, b) => b.savedAt! - a.savedAt!);
  useEffect(() => {
    if (!ref.current || !requested) return;
    ref.current.open = true;
    ref.current.scrollIntoView({ block: "start" });
  }, [requested]);
  if (!rows.length && !requested) return null;
  const projects = s.brief.projects.filter((p) => p.value !== 100 && p.stage !== "released");
  const groups = [
    ["Main", projects.filter((p) => !p.parked && (p.priority === "high" || p.priority === "urgent"))],
    ["Normal priority", projects.filter((p) => !p.parked && p.priority === "normal")],
    ["Side", projects.filter((p) => !p.parked && p.priority === "low")],
    ["Paused", projects.filter((p) => p.stage === "paused")],
  ] as const;
  return (
    <details ref={ref} className="aa-follow-ups aa-focus-changes">
      <summary>
        <Layers />
        Project focus <span>{pending.length ? pending.length + " to review" : "In Projects"}</span>
        <ChevronDown />
      </summary>
      {remote && !!pending.length && <p>Review proposals on the host Dashboard when parked.</p>}
      {pending.map((row) => (
        <Change {...props} key={row.id} row={row} />
      ))}
      <article aria-label="Current tracker">
        <div className="aa-kicker">Current tracker</div>
        {!projects.length && <p>No open projects.</p>}
        {groups.map(
          ([label, group]) =>
            group.length > 0 && (
              <div key={label}>
                <strong>{label}</strong>
                <div>
                  {group.map((p) => p.name + (p.priority === "urgent" ? " (urgent)" : "")).join(" · ")}
                </div>
              </div>
            ),
        )}
        <small>Use the project’s exact name to request a priority change, pause or restart tracking.</small>
      </article>
      {!!saved.length && (
        <details>
          <summary>
            Saved changes · {saved.length}
            <ChevronDown />
          </summary>
          {saved.map((row) => (
            <Change {...props} key={row.id} row={row} />
          ))}
        </details>
      )}
    </details>
  );
}
