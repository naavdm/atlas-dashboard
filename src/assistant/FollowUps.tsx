import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ClipboardCheck, ArrowUpRight, ChevronDown } from "lucide-react";
import type { Snapshot, Command, FollowUp } from "./contracts";

type Props = {
  s: Snapshot;
  workspace: string;
  remote: boolean;
  call: boolean;
  write: (command: Command) => Promise<Snapshot>;
  close: () => void;
};
type Item = Props & { row: FollowUp };
function Review({ row, s, write, workspace, call, close }: Item) {
  const client = useQueryClient();
  const [title, rename] = useState(row.title),
    [date, schedule] = useState(row.dueDate ?? ""),
    [project, select] = useState({ key: row.project, name: row.name }),
    [busy, wait] = useState(false),
    [remove, confirm] = useState(false);
  const choices = s.brief.projects.filter((p) => !p.parked);
  const changed = !!project.key && !choices.some((p) => p.key === project.key && p.name === project.name);
  const submit = async (c: Command) => {
    wait(true);
    try {
      await write(c);
    } catch {
      // The parent displays the error and fetches the latest journal.
    } finally {
      if (c.type !== "dismissTask") {
        for (const kind of ["todos", "activity"])
          void client.invalidateQueries({ queryKey: ["atlas-home", kind, workspace] });
      }
      wait(false);
    }
  };
  const discard = remove ? (
    <div className="aa-row">
      <button type="button" disabled={busy} onClick={() => confirm(false)}>
        Keep
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => void submit({ type: "dismissTask", id: row.id, state: row.state })}
      >
        {row.state === "draft" ? "Confirm discard" : "Remove receipt only"}
      </button>
    </div>
  ) : (
    <button type="button" disabled={busy} onClick={() => confirm(true)}>
      {row.state === "draft" ? "Discard" : "Dismiss"}
    </button>
  );
  if (row.state !== "draft")
    return (
      <>
        {row.state === "checking" && (
          <p>
            Save unconfirmed. Verify the original task before adding anything else. Checking never resends it.
          </p>
        )}
        <div className="aa-row">
          {row.state === "checking" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void submit({ type: "checkTask", id: row.id })}
            >
              Check save
            </button>
          )}
          {!call && (
            <a href={"#tasks/" + row.id} onClick={close}>
              Open task <ArrowUpRight />
            </a>
          )}
          {discard}
        </div>
      </>
    );
  return (
    <form
      className="aa-task-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!changed && !busy && !remove && title.trim())
          void submit({
            type: "createTask",
            id: row.id,
            tracker: s.brief.revision,
            project: project.key,
            name: project.name,
            title,
            dueDate: date || null,
          });
      }}
    >
      <label>
        Task title
        <input required maxLength={160} value={title} onChange={(e) => rename(e.target.value)} />
      </label>
      <div className="aa-destination">
        <label>
          Task list
          <select
            value={changed ? "unavailable" : project.key}
            onChange={(e) => {
              const p = choices.find((p) => p.key === e.target.value);
              select({ key: p?.key ?? "", name: p?.name ?? "" });
            }}
          >
            {changed && (
              <option disabled value="unavailable">
                Choose again
              </option>
            )}
            <option value="">Personal inbox</option>
            {choices.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Due date
          <input
            type="date"
            min="2000-01-01"
            max="2199-12-31"
            value={date}
            onChange={(e) => schedule(e.target.value)}
          />
        </label>
      </div>
      {changed && <small>The original project changed. Choose a list to continue.</small>}
      <div className="aa-row">
        <button type="submit" className="aa-save-task" disabled={busy || changed || remove || !title.trim()}>
          Add to Tasks
        </button>
        {discard}
      </div>
    </form>
  );
}
function Card(props: Item) {
  const { row, remote } = props;
  return (
    <article data-atlas-review={"task-" + row.id} tabIndex={-1}>
      <div className="aa-kicker">
        {row.state === "saved"
          ? "Added to Tasks"
          : row.state === "checking"
            ? "Needs verification"
            : "Private draft"}{" "}
        · {row.name || "Personal inbox"}
      </div>
      {(remote || row.state !== "draft") && (
        <strong>
          {row.title}
          {row.dueDate ? " · " + row.dueDate : ""}
        </strong>
      )}
      <small className="aa-captured">
        {row.savedAt ? "Created" : "Captured"}{" "}
        {new Date(row.savedAt ?? row.at).toLocaleString([], {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })}
      </small>
      {!remote && <Review {...props} />}
    </article>
  );
}
export function FollowUps(props: Props) {
  const rows = props.s.followUps ?? [];
  const pending = rows.filter((r) => r.state !== "saved"),
    saved = rows.filter((r) => r.state === "saved").sort((a, b) => b.savedAt! - a.savedAt!);
  if (!rows.length) return null;
  return (
    <details
      className="aa-follow-ups"
      onToggle={(e) => {
        if (e.currentTarget.open && !e.currentTarget.contains(document.activeElement))
          e.currentTarget.scrollIntoView({ block: "start" });
      }}
    >
      <summary>
        <ClipboardCheck />
        Follow-ups <span>{pending.length ? pending.length + " to review" : "Recently added"}</span>
        <ChevronDown />
      </summary>
      {pending.length > 0 && (
        <p>
          {props.remote
            ? "Review on the host Dashboard to add tasks."
            : "Only the title, list and due date go to Tasks. No agent will be contacted."}
        </p>
      )}
      {pending.map((row) => (
        <Card key={row.id} row={row} {...props} />
      ))}
      {saved.length > 0 && (
        <details>
          <summary>
            Added to Tasks · {saved.length}
            <ChevronDown />
          </summary>
          {saved.map((row) => (
            <Card key={row.id} row={row} {...props} />
          ))}
        </details>
      )}
    </details>
  );
}
