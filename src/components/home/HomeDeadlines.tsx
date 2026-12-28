import { useWidgetPreview } from "./widget-options";
import { useDeadlines, useStudio } from "../../studio/state";
import { useState, useRef, useEffect, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Trash2, X } from "lucide-react";
import { homeDeadlinesSchema, type HomeDeadlinesState } from "@shared/atlas-home";
import { workspaceRequest, WorkspaceRequestError } from "../../api/workspace";
import { deadlinePresentation } from "../../lib/home-deadlines";
export function HomeDeadlines({
  companyId,
  now,
  renderGauge,
  onReady,
}: {
  companyId: string;
  onReady?: (ready: boolean) => void;
  now: number;
  renderGauge: (props: { value: string; detail: string; percent?: number }) => ReactNode;
}) {
  const previewing = useWidgetPreview();
  const { timeZone } = useStudio();
  const key = ["atlas-home", "deadlines", companyId];
  const endpoint = "/atlas/owner/deadlines/" + encodeURIComponent(companyId);
  const cache = useQueryClient();
  const pending = useRef<{ signature: string; body: unknown } | null>(null);
  const query = useDeadlines();
  useEffect(() => {
    if (!previewing) onReady?.(!query.isPending);
  }, [onReady, query.isPending, previewing]);
  const [title, setTitle] = useState(""),
    [dueDate, setDueDate] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const presentation = deadlinePresentation(
    query.data?.items.find((item) => item.id === query.data?.selectedId),
    now,
    timeZone,
  );
  async function save(
    change:
      | { action: "create"; id: string; title: string; dueDate: string }
      | { action: "select"; id: string | null }
      | { action: "remove"; id: string },
  ) {
    if (busy || !query.data) return;
    setBusy(true);
    setError("");
    const signature = JSON.stringify(
      change.action === "create"
        ? { action: change.action, title: change.title, dueDate: change.dueDate }
        : change,
    );
    if (pending.current?.signature !== signature)
      pending.current = {
        signature,
        body: { ...change, requestId: crypto.randomUUID(), expectedRevision: query.data.revision },
      };
    try {
      const data = homeDeadlinesSchema.parse(
        await workspaceRequest<HomeDeadlinesState>(endpoint, "POST", pending.current.body),
      );
      cache.setQueryData(key, data);
      pending.current = null;
      if (change.action === "create") {
        setTitle("");
        setDueDate("");
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the deadline. Please try again.");
      // Recover the authoritative state even if the server saved before a response was lost.
      await cache.invalidateQueries({ queryKey: key });
      if (failure instanceof WorkspaceRequestError && failure.status >= 400 && failure.status < 500)
        pending.current = null;
    } finally {
      setBusy(false);
    }
  }
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
        className={`home-gauge-button ${presentation.late ? "home-deadline-late" : ""}`}
        aria-label="Manage deadlines"
      >
        {renderGauge(
          query.isPending
            ? { value: "—", detail: "Loading deadlines" }
            : query.error
              ? { value: "—", detail: "Could not load · retry" }
              : presentation,
        )}
      </button>
      <dialog
        ref={dialog}
        className="home-detail-dialog"
        aria-label="Deadlines"
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <section>
          <header>
            <h2>Deadlines</h2>
            <button type="button" aria-label="Close deadlines" onClick={() => dialog.current?.close()}>
              <X size={18} aria-hidden />
            </button>
          </header>
          <p>Choose a deadline for Home. Each date ends at midnight in your time zone.</p>
          {query.error && (
            <p role="alert">
              Could not load your deadlines. <button onClick={() => void query.refetch()}>Try again</button>
            </p>
          )}
          {error && (
            <p role="alert" className="home-warning">
              {error}
            </p>
          )}
          {query.data && (
            <>
              <ul className="home-deadline-list">
                <li>
                  <button
                    disabled={busy}
                    aria-pressed={query.data.selectedId === null}
                    onClick={() => void save({ action: "select", id: null })}
                  >
                    No deadline selected
                  </button>
                </li>
                {[...query.data.items]
                  .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
                  .map((item) => (
                    <li key={item.id}>
                      <button
                        disabled={busy}
                        aria-pressed={query.data.selectedId === item.id}
                        onClick={() => void save({ action: "select", id: item.id })}
                      >
                        <strong>{item.title}</strong>
                        <small>
                          {item.dueDate} · {deadlinePresentation(item, now, timeZone).detail.split(" · ")[0]}
                        </small>
                      </button>
                      <button
                        disabled={busy}
                        aria-label={`Remove ${item.title}`}
                        onClick={() => void save({ action: "remove", id: item.id })}
                      >
                        <Trash2 size={15} />
                      </button>
                    </li>
                  ))}
              </ul>
              <form
                aria-label="New deadline"
                className="home-deadline-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void save({ action: "create", id: crypto.randomUUID(), title: title.trim(), dueDate });
                }}
              >
                <label>
                  Deadline name
                  <input
                    required
                    maxLength={120}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="For example, Project launch"
                  />
                </label>
                <label>
                  Due date
                  <input
                    type="date"
                    required
                    min="2000-01-01"
                    max="2199-12-31"
                    value={dueDate}
                    onChange={(event) => setDueDate(event.target.value)}
                  />
                </label>
                <button disabled={busy || !title.trim() || !dueDate} type="submit">
                  {busy ? "Saving…" : "Add and select deadline"}
                </button>
              </form>
            </>
          )}
        </section>
      </dialog>
    </>
  );
}
