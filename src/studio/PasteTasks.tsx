import { useEffect, useState, type ClipboardEvent } from "react";
import { ArrowLeft, ClipboardList } from "lucide-react";
import { listLimit, listSize, reviewedTasks, taskLines } from "@shared/task-lines";
import { credentialText, credentialWarning } from "@shared/credential-text";
import { todoLimit } from "@shared/todos";
import { counted } from "@shared/wording";
import { useStudio, useTasks } from "./state";
import { ErrorLine, Modal, ProjectField } from "./ui";
import { useDraftProject } from "./DraftGuard";

type DraftList = {
  titles: string[];
  project: string;
  mode: "setup" | "plan";
  capacity: number;
  apply: (titles: string[], planned: boolean) => void;
  plannedLabel?: string;
};
type Props = { close: () => void; initial?: string; draft?: DraftList };
type Review = ReturnType<typeof taskLines> & {
  revision: number;
  items: ReturnType<typeof reviewedTasks>;
  day: string;
};

export function useUnfinishedDraft(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
}

// Listen to an explicit paste, never the system clipboard or an HTML payload.
export function listPaste(event: ClipboardEvent<HTMLInputElement>, show: (text: string) => void) {
  if (event.currentTarget.value) return;
  const text = event.clipboardData.getData("text/plain");
  if (!/[\r\n]/.test(text.trim())) return;
  event.preventDefault();
  show(text);
}
export function PasteButton({ open, disabled }: { open: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="st-link" disabled={disabled} onClick={open}>
      <ClipboardList size={15} /> Paste a list
    </button>
  );
}
function issue(text: string) {
  return text.length > listSize
    ? "Paste up to 40,000 characters at a time."
    : credentialText(text)
      ? credentialWarning
      : "";
}

export function PasteTasks({ close, initial = "", draft }: Props) {
  const { today } = useStudio();
  const { query, data, save, error, busy, setError } = useTasks();
  const [text, write] = useState(() => (issue(initial) ? "" : initial));
  const [planned, plan] = useState(!!draft);
  const project = useDraftProject("", query.data);
  const destination = draft?.project ?? project.name;
  const [review, show] = useState<Review>();
  const [selected, select] = useState(new Set<string>());
  const [leaving, leave] = useState(false);
  const [saved, done] = useState(0);
  const [warning, warn] = useState(() => issue(initial));
  const capacity = Math.max(
    0,
    Math.min(listLimit, draft?.capacity ?? listLimit, todoLimit - data.items.length),
  );
  const stale =
    !!review && (review.revision !== data.revision || (!draft && planned && today !== review.day));
  const canSave =
    !!review && !stale && !!query.data && !busy && selected.size > 0 && selected.size <= capacity;
  useUnfinishedDraft(!!text.trim() && !saved);
  function exit() {
    if (!text.trim() || saved) close();
    else leave(true);
  }
  function preview() {
    setError("");
    warn("");
    if (!query.data || (!draft && project.blocked)) return;
    try {
      const lines = taskLines(text, {
        project: destination,
        existing: data.items,
        draft: draft?.titles,
        setup: draft?.mode === "setup",
      });
      const items = draft
        ? []
        : reviewedTasks(lines.titles, destination, planned ? today : null, new Date().toISOString());
      show({ ...lines, revision: data.revision, items, day: today });
      select(new Set(lines.titles.length <= capacity ? lines.titles : []));
    } catch (e) {
      warn(
        e instanceof Error && e.name === "Error"
          ? e.message
          : "Review the titles and project before continuing.",
      );
    }
  }
  async function apply() {
    if (!canSave || !review) return;
    if (draft) {
      draft.apply(
        review.titles.filter((t) => selected.has(t)),
        planned,
      );
      return;
    }
    const items = review.items.filter((t) => selected.has(t.title));
    if (await save({ action: "transfer", items }, review.revision)) done(items.length);
  }
  return (
    <Modal title="Paste a task list" close={exit} busy={busy}>
      <div className="st-stack">
        {!!saved ? (
          <>
            <strong role="status">
              {counted(saved, "task")} added to {destination || "Tasks"}
            </strong>
            <button type="button" className="st-btn primary" onClick={close}>
              Done
            </button>
          </>
        ) : (
          <>
            {!review ? (
              <>
                <label>
                  One task per line
                  <textarea
                    value={text}
                    data-focus
                    rows={6}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={"Review the open changes\nCheck the build\nWrite the release notes"}
                    onChange={(e) => {
                      const message = issue(e.target.value);
                      warn(message);
                      if (!message) write(e.target.value);
                    }}
                  />
                </label>
                <small>
                  Plain text, bullets or checkboxes. Completed items and matching open tasks in the same
                  project are skipped.
                </small>
                {!draft && (
                  <>
                    <ProjectField data={data} value={project.name} change={project.select} />
                    {project.notice}
                  </>
                )}
                <label className="st-check">
                  <input type="checkbox" checked={planned} onChange={(e) => plan(e.target.checked)} />
                  {draft?.plannedLabel ?? "Plan for today"}
                </label>
                {query.isError && (
                  <button type="button" className="st-link" onClick={() => void query.refetch()}>
                    Check the task list again
                  </button>
                )}
                <ErrorLine error={warning} />
                <footer className="st-actions">
                  <button type="button" className="st-link" onClick={close}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="st-btn primary"
                    disabled={!text.trim() || !!warning || !query.data || (!draft && project.blocked)}
                    onClick={preview}
                  >
                    Review tasks
                  </button>
                </footer>
              </>
            ) : (
              <>
                <div className="st-between">
                  <strong role="status">
                    {selected.size} of {review.titles.length} selected
                  </strong>
                  {!!review.titles.length && review.titles.length <= capacity && (
                    <button
                      className="st-link"
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        select(new Set(selected.size === review.titles.length ? [] : review.titles))
                      }
                    >
                      {selected.size === review.titles.length ? "Clear selection" : "Select all"}
                    </button>
                  )}
                </div>
                {(!!review.checked || !!review.invalid || !!review.duplicates) && (
                  <small>
                    Skipped ·{" "}
                    {[
                      review.checked ? review.checked + " completed" : "",
                      review.duplicates ? counted(review.duplicates, "duplicate") : "",
                      review.invalid ? review.invalid + " invalid" : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    {!!review.invalid && " · Use short titles of up to 160 characters."}
                  </small>
                )}
                {review.titles.length > capacity && (
                  <small>Choose up to {capacity}. The list is longer than the available space.</small>
                )}
                {review.titles.length ? (
                  <div
                    style={{
                      maxHeight: "38dvh",
                      overflowY: "auto",
                      padding: "4px",
                      overflowWrap: "anywhere",
                    }}
                  >
                    {review.titles.map((t) => (
                      <label key={t} className="st-check" style={{ minHeight: "40px" }}>
                        <input
                          type="checkbox"
                          checked={selected.has(t)}
                          disabled={busy || (!selected.has(t) && selected.size >= capacity)}
                          onChange={() =>
                            select((current) => {
                              const next = new Set(current);
                              if (next.has(t)) next.delete(t);
                              else next.add(t);
                              return next;
                            })
                          }
                        />
                        {t}
                      </label>
                    ))}
                  </div>
                ) : (
                  <p>No new tasks. Edit the list to check again.</p>
                )}
                <small>
                  {draft
                    ? "You can still change individual tasks before saving."
                    : "Only selected titles will be saved. Due dates stay empty."}
                </small>
                {stale && (
                  <p role="alert">Your day or task list changed. Go back and review the current matches.</p>
                )}
                <ErrorLine error={error} />
                <footer className="st-actions">
                  <button
                    type="button"
                    className="st-link"
                    disabled={busy}
                    onClick={() => {
                      show(undefined);
                      setError("");
                    }}
                  >
                    <ArrowLeft size={15} /> Edit list
                  </button>
                  <button
                    type="button"
                    className="st-btn primary"
                    disabled={!canSave}
                    onClick={() => void apply()}
                  >
                    {busy ? "Saving…" : draft ? "Add to plan" : "Add " + counted(selected.size, "task")}
                  </button>
                </footer>
              </>
            )}
          </>
        )}
      </div>
      {leaving && (
        <Modal compact title="Discard this list?" close={() => leave(false)}>
          <div className="st-stack">
            <p>The pasted titles have not been added.</p>
            <footer className="st-actions">
              <button type="button" className="st-btn" onClick={() => leave(false)}>
                Keep editing
              </button>
              <button type="button" className="st-btn danger" onClick={close}>
                Discard list
              </button>
            </footer>
          </div>
        </Modal>
      )}
    </Modal>
  );
}
