import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, CheckCheck, CircleCheck, RefreshCw } from "lucide-react";
import { todoistReviewReply, type TodoistReviewReply } from "@shared/todoist-review";
import type { Todo } from "@shared/todos";
import type { Connections } from "@shared/connections";
import { workspaceRequest } from "../api/workspace";
import { dateStamp, endpoint, go, problem, useStudio, useTodoData } from "./state";
import { ErrorLine, Modal, Panel } from "./ui";
import "./todoist-review.css";

const notes = {
  unverified:
    "No matching completion was confirmed in the last 30 days. A missing task may have moved or been deleted.",
  moved: "The project, section or parent changed. Review the current location directly in Todoist.",
  changed: "The Todoist task changed after you copied it. Compare it in Todoist before marking it done.",
  recurring: "Recurring task. Review the next occurrence directly in Todoist.",
  account: "The connected account doesn’t match this copy. Check which Todoist account is connected.",
  shared: "Shared or assigned work. Check who owns this task directly in Todoist.",
  children: "This task has subtasks. Review them directly in Todoist.",
  incomplete: "Atlas couldn’t verify the original task and project. Check the task directly in Todoist.",
  ambiguous: "This task has conflicting records. Check it directly in Todoist.",
  historyOff:
    "This task is absent from the open list. Turn on Check recent completions to verify its status.",
};
type Review = {
  task: Todo;
  revision: number;
  connectionRevision?: string;
  reading?: TodoistReviewReply;
  error?: string;
  label: string;
  received?: number;
};
const ttl = 60000;

export function TodoistReview({
  sources,
  selected,
  focus,
}: {
  sources: Connections;
  selected: string;
  focus: string;
}) {
  const { workspace } = useStudio();
  const tasks = useTodoData();
  const client = useQueryClient();
  const [review, set] = useState<Review>();
  const [filter, search] = useState("");
  const [limit, more] = useState(3);
  const [visited, visit] = useState(false);
  const [expired, expire] = useState(false);
  const [confirmed, record] = useState<{ task: string; at: string; revision: number; checked: number }>();
  const [busy, wait] = useState(false);
  const [cooling, cool] = useState(false);
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  useEffect(() => {
    if (!cooling) return;
    const timer = setTimeout(() => cool(false), 1100);
    return () => clearTimeout(timer);
  }, [cooling]);
  useEffect(() => {
    if (!review?.reading) return;
    const timer = setTimeout(() => expire(true), ttl);
    return () => clearTimeout(timer);
  }, [review?.reading]);
  if (workspace.preview || sources.preview || !tasks.data) return null;
  const providers = sources.sources.filter((s) => s.config.source === "todoist");
  const source = providers.length === 1 ? providers[0] : undefined;
  if (selected && selected !== source?.config.id) return null;
  const data = tasks.data;
  const copies = data.items
    .filter(
      (t) =>
        t.completedAt && !t.repeat && t.external?.kind === "todoist" && (!focus || t.external.key === focus),
    )
    .sort((a, b) => b.completedAt!.localeCompare(a.completedAt!));
  if (!copies.length) return null;
  const eligible = (t: Todo) =>
    t.todoistOrigin?.sourceId === source?.config.id &&
    !!source?.config.enabled &&
    source.auth !== "needed" &&
    t.todoistOrigin?.state === "ready";
  function reason(t: Todo) {
    if (!t.todoistOrigin) return "Older copy · review directly in Todoist";
    if (source?.config.id !== t.todoistOrigin.sourceId) return "Original connection unavailable";
    if (!source.config.enabled) return "Todoist paused";
    if (source.auth === "needed") return "Reconnect Todoist";
    if (t.todoistOrigin.state !== "ready") return notes[t.todoistOrigin.state];
    return source.config.label;
  }
  function close() {
    request.current++;
    wait(false);
    set(undefined);
  }
  async function read(task: Todo, action: "review" | "check") {
    if (!source || busy || cooling || !eligible(task)) return;
    const generation = ++request.current;
    const draft = { task, revision: data.revision, connectionRevision: source.configRevision, label: source.config.label };
    set(draft);
    visit(false);
    expire(false);
    wait(true);
    try {
      const payload = await workspaceRequest(
        endpoint("todoist-review", workspace.id),
        "POST",
        {
          action,
          task: task.id,
          source: source.config.id,
          connectionRevision: draft.connectionRevision,
          expectedRevision: data.revision,
        },
        20000,
      );
      const reading = todoistReviewReply.parse(payload);
      // A review changes only the provider read cache. Re-read local snapshots
      // before revealing a link and disregard late replies from closed dialogs.
      await Promise.all(
        ["connections", "todos"].map((kind) =>
          client.invalidateQueries({
            queryKey: ["atlas-home", kind, workspace.id],
          }),
        ),
      );
      if (generation === request.current) {
        set({ ...draft, reading, received: Date.now() });
        if (reading.status === "completed")
          record({
            task: task.id,
            at: reading.completedAt,
            revision: data.revision,
            checked: reading.checked,
          });
      }
    } catch (e) {
      if (generation === request.current) {
        set({ ...draft, error: problem(e) });
        void client.invalidateQueries({ queryKey: ["atlas-home", "connections", workspace.id] });
        void client.invalidateQueries({ queryKey: ["atlas-home", "todos", workspace.id] });
      }
    } finally {
      if (generation === request.current) {
        wait(false);
        cool(true);
      }
    }
  }
  const list = copies.filter((t) => t.title.toLowerCase().includes(filter.trim().toLowerCase()));
  const reading = review?.reading;
  const unchanged =
    review &&
    data.revision === review.revision &&
    eligible(review.task) &&
    source?.config.label === review.label &&
    source.configRevision === review.connectionRevision;
  const stale =
    !!reading && (!unchanged || !!source?.error || source?.updated !== reading.checked || expired);
  return (
    <Panel title="Done in Atlas" icon={CircleCheck} className="st-todoist-review">
      <div className="st-between">
        <small>Todoist · Compare a completed copy. Atlas never changes the original.</small>
        {(!source || !source.config.enabled || source.auth === "needed") && (
          <button
            className="st-link"
            onClick={() => go("integrations", source ? "manage:" + source.config.id : "connect:todoist")}
          >
            {source ? "Manage Todoist" : "Connect Todoist"}
          </button>
        )}
      </div>
      {copies.length > 3 && (
        <input
          type="search"
          aria-label="Find completed Todoist copies"
          value={filter}
          placeholder="Find a completed copy"
          onChange={(e) => {
            search(e.target.value);
            more(3);
          }}
        />
      )}
      <ul>
        {list.slice(0, limit).map((task) => (
          <li key={task.id}>
            <div>
              <strong>{task.title}</strong>
              <small>
                {reason(task)} · {dateStamp(task.completedAt!)}
              </small>
              {confirmed?.task === task.id &&
                confirmed.revision === data.revision &&
                source?.updated === confirmed.checked &&
                !source.error &&
                eligible(task) && (
                  <small className="st-good">Done in Todoist · {dateStamp(confirmed.at)}</small>
                )}
            </div>
            {eligible(task) && (
              <button
                type="button"
                className="st-btn"
                aria-label={"Review Todoist task " + task.title}
                disabled={busy || cooling}
                onClick={() => void read(task, "review")}
              >
                Review
              </button>
            )}
          </li>
        ))}
      </ul>
      {!list.length && <small>No matching local completions.</small>}
      {list.length > limit && (
        <button className="st-link" onClick={() => more(limit + 10)}>
          Show more copies
        </button>
      )}
      {review && (
        <Modal title="Review Todoist task" close={close}>
          <div className="st-stack st-todoist-detail">
            <div className="st-todoist-pair">
              <small className="st-good">
                <CircleCheck size={15} aria-hidden />
                Done in Atlas · {dateStamp(review.task.completedAt!)}
              </small>
              <strong>{review.task.title}</strong>
            </div>
            <small>Todoist connection · {review.label}</small>
            {busy && <div role="status">Checking Todoist…</div>}
            {review.error && <ErrorLine error={review.error} />}
            {stale && (
              <p role="status">The review expired or the task changed. Check again before opening Todoist.</p>
            )}
            {reading && !stale && (
              <>
                {reading.status === "open" ? (
                  <>
                    <div className="st-todoist-pair" role="status">
                      <small>Open in Todoist · {reading.project}</small>
                      <strong>{reading.title}</strong>
                    </div>
                    {!visited ? (
                      <>
                        <p>
                          Open this task in the same Todoist account and confirm it there. Atlas sends no
                          changes.
                        </p>
                        <a
                          className="st-btn primary"
                          target="_blank"
                          rel="noopener noreferrer"
                          href={reading.url}
                          onClick={(e) => {
                            if (stale || !review.received || Date.now() - review.received > ttl) {
                              e.preventDefault();
                              expire(true);
                              return;
                            }
                            visit(true);
                          }}
                        >
                          Open task in Todoist <ArrowUpRight size={16} aria-hidden />
                        </a>
                      </>
                    ) : (
                      <small role="status">
                        Finish in Todoist, then return here to check. Opening the link does not complete the
                        task.
                      </small>
                    )}
                  </>
                ) : reading.status === "completed" ? (
                  <div className="st-todoist-pair" role="status">
                    <small className="st-good">
                      <CheckCheck size={16} aria-hidden />
                      Done in Todoist
                    </small>
                    <strong>{dateStamp(reading.completedAt)}</strong>
                  </div>
                ) : (
                  <p role="status">{notes[reading.status]}</p>
                )}
                <small>Checked {dateStamp(reading.checked)} · Your local copy stays complete.</small>
              </>
            )}
            {!busy && unchanged && source && (
              <>
                {source.config.reviewClosed ? (
                  <button
                    className="st-btn"
                    disabled={cooling}
                    onClick={() => void read(review.task, "check")}
                  >
                    <RefreshCw size={15} aria-hidden />
                    Check completion
                  </button>
                ) : (
                  <>
                    <small>
                      To verify a completion here, enable Check recent completions in Todoist settings.
                    </small>
                    <div className="st-tools">
                      <button
                        className="st-link"
                        disabled={cooling}
                        onClick={() => void read(review.task, "review")}
                      >
                        Refresh status
                      </button>
                      <button
                        className="st-link"
                        onClick={() => {
                          close();
                          go("integrations", "manage:" + source.config.id);
                        }}
                      >
                        Todoist settings
                      </button>
                    </div>
                  </>
                )}
              </>
            )}
            {!busy && !unchanged && <small>Close this review and check the latest task list.</small>}
          </div>
        </Modal>
      )}
    </Panel>
  );
}
