import { incomingReports } from "../lib/portfolio-review";
import { useMemo, useState } from "react";
import { projectRepositories } from "@shared/projects";
import { gitlabMatches } from "@shared/gitlab";
import { remoteName } from "./ProjectLinks";
import { ArrowDownToLine, PlugZap } from "lucide-react";
import { canFollow, proofFor, priorKey, relinkCandidate } from "@shared/task-link";
import { externalTask, watchedFields, type CollectedTask } from "@shared/todos";
import { type Connection, type ExternalItem } from "@shared/connections";
import { SourceNote, useSources, active, isWork, incoming, externalKey } from "./connections";
import { TodoistReview } from "./TodoistReview";
import { TaskEdit, type ImportedTask } from "./TaskEdit";
import { go, dateStamp, useTasks } from "./state";
import { OutLink, Fold, ErrorLine, Load, Empty, Panel, Modal } from "./ui";

export function SourceItems({
  items,
  targetProject,
}: {
  items: { source: Connection; item: ExternalItem }[];
  targetProject?: string;
}) {
  const [query, filter] = useState("");
  const [kind, pick] = useState("");
  const [limit, more] = useState(15);
  const [draft, setDraft] = useState<{ imported: ImportedTask; project: string; date?: string }>();
  const { data, query: tasks, save, error, busy, setError } = useTasks();
  const linked = useMemo(() => {
    const remotes = new Map<string, string[]>();
    for (const project of data.projects ?? [])
      for (const remote of projectRepositories(project)) {
        const names = remotes.get(remote) ?? [];
        names.push(project.name);
        remotes.set(remote, names);
      }
    return remotes;
  }, [data.projects]);
  function target(source: Connection, item: ExternalItem) {
    if (targetProject) return { name: targetProject, reason: "Project view" };
    const projects = linked.get(remoteName(source));
    if (!projects) {
      if (source.config.gitlabTracking) return { name: "", reason: "Choose an Atlas project" };
      return { name: item.project, reason: "" };
    }
    if (projects.length !== 1) return { name: "", reason: "Shared repository · choose a project" };
    const project = data.projects?.find((p) => p.name === projects[0]);
    if (project && !gitlabMatches(project, source))
      return { name: "", reason: "Verify GitLab project or choose manually" };
    if (project?.archived)
      return { name: "", reason: "Archived project · choose a project" };
    return { name: projects[0], reason: "Repository match" };
  }
  const [selected, select] = useState<CollectedTask[] | null>(null);
  const [override, assign] = useState("");
  const [follow, track] = useState(false);
  const copiedTasks = new Map(data.items.filter((t) => t.external).map((t) => [t.external!.key, t]));
  const [edit, open] = useState("");
  const [message, setMessage] = useState("");
  const kinds = Array.from(new Set(items.map((i) => i.item.kind)));
  const editable = data.items.find((t) => t.id === edit);
  const results = items.filter(
    ({ source, item: t }) =>
      (!kind || t.kind === kind) &&
      [source.config.label, t.title, t.project, t.detail, t.state, t.tags?.join(" ")]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  function collect(source: Connection, item: ExternalItem): CollectedTask {
    return {
      id: crypto.randomUUID(),
      title: item.title,
      external: externalTask.parse({ kind: source.config.source, key: externalKey(source, item) }),
      description: [item.detail, item.url].filter(Boolean).join("\n"),
      priority: item.priority ?? "normal",
      tags: item.tags,
      minutes: item.minutes,
      time: item.time,
      project: target(source, item).name,
      dueDate: item.due,
    };
  }
  const eligibleBySource = items.filter((r) => isWork(r.item));
  const eligible = results.filter(
    ({ item, source }) => isWork(item) && !copiedTasks.has(externalKey(source, item)),
  );
  async function copyAll() {
    if (!selected?.length) return;
    const itemsByKey = new Map(eligibleBySource.map((e) => [externalKey(e.source, e.item), e]));
    const items = selected.map((row) => {
      const item = override.trim() ? { ...row, project: override.trim() } : row;
      if (!follow) return item;
      const match = itemsByKey.get(row.external.key);
      if (!match || !canFollow(match.source, match.item)) return item;
      return {
        ...item,
        follow: {
          sourceId: match.source.config.id,
          fields: watchedFields.filter(
            (field) =>
              field === "title" ||
              (field === "dueDate" && !!row.dueDate) ||
              (field === "priority" && !!match.item.priority) ||
              (field === "time" && !!row.time && !!row.dueDate),
          ),
        },
      };
    });
    const linked = items.filter((i) => i.follow).length;
    if (follow && linked !== items.length)
      return setError(
        "Some selected items are stale or unavailable. Refresh, select again or copy without following.",
      );
    if (await save({ action: "collect", items })) {
      setMessage(items.length + " copied to Tasks." + (linked ? " Following source changes." : ""));
      select(null);
      assign("");
      track(false);
    }
  }
  return (
    <>
      <div className="st-tools">
        <input
          className="grow"
          type="search"
          value={query}
          aria-label="Filter source items"
          placeholder="Find an item…"
          onChange={(e) => filter(e.target.value)}
        />
        {kinds.length > 1 && (
          <select
            aria-label="Source item type"
            className="st-auto"
            value={kind}
            onChange={(e) => pick(e.target.value)}
          >
            <option value="">All types</option>
            {kinds.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        )}
      </div>
      {selected ? (
        <div className="st-stack">
          <div className="st-tools">
            <button
              className="st-link"
              disabled={busy}
              onClick={() => {
                const chosen = new Set(selected.map((s) => s.external.key));
                select([
                  ...selected,
                  ...eligible
                    .filter(({ source, item }) => !chosen.has(externalKey(source, item)))
                    .slice(0, 100 - selected.length)
                    .map(({ source, item }) => collect(source, item)),
                ]);
              }}
            >
              Select matching · up to 100
            </button>
            <button className="st-link" disabled={busy} onClick={() => select([])}>
              Clear
            </button>
            <button
              className="st-link"
              disabled={busy}
              onClick={() => {
                select(null);
                setError("");
              }}
            >
              Cancel selection
            </button>
          </div>
          <label>
            Local project override
            <input
              disabled={busy}
              maxLength={48}
              placeholder="Use suggested projects"
              value={override}
              onChange={(e) => assign(e.target.value)}
            />
          </label>
          <small>
            Copies titles, dates, source details and available priority into Atlas. Only the current
            occurrence of a recurring task is copied. The originals stay unchanged.
          </small>
          <label className="st-check">
            <input
              type="checkbox"
              checked={follow}
              disabled={busy}
              onChange={(e) => track(e.target.checked)}
            />
            Follow titles and available dates and priorities after copying
          </label>
          <button
            className="st-btn primary"
            disabled={!selected.length || busy}
            onClick={() => void copyAll()}
          >
            Copy {selected.length} to Tasks
          </button>
        </div>
      ) : (
        eligible.length > 0 && (
          <button
            className="st-link"
            disabled={!tasks.data}
            onClick={() => {
              select([]);
              track(false);
              setMessage("");
            }}
          >
            Select multiple
          </button>
        )
      )}
      {message && <small role="status">{message}</small>}
      <ErrorLine error={error} />
      <div>
        {results.slice(0, limit).map(({ source, item: t }) => {
          const key = externalKey(source, t);
          const suggestion = target(source, t);
          const copied = copiedTasks.get(key);
          const previous = !copied && copiedTasks.get(priorKey(source, t) ?? "");
          const differs =
            copied &&
            (copied.title !== t.title ||
              copied.dueDate !== t.due ||
              copied.project !== suggestion.name ||
              (t.priority && t.priority !== copied.meta?.priority) ||
              (t.time && t.time !== copied.meta?.time) ||
              (t.minutes && t.minutes !== copied.meta?.minutes) ||
              t.tags?.some((tag) => !copied.meta?.tags.includes(tag)));
          const checked = selected?.some((s) => s.external.key === key) ?? false;
          return (
            <div key={key} className="st-row st-mobile-row">
              {selected && isWork(t) && !copied && (
                <input
                  type="checkbox"
                  aria-label={"Select " + t.title}
                  checked={checked}
                  disabled={busy || (!checked && selected.length >= 100)}
                  onChange={(e) =>
                    select(
                      e.target.checked
                        ? [...selected, collect(source, t)]
                        : selected.filter((s) => s.external.key !== key),
                    )
                  }
                />
              )}
              <div className="grow">
                <small>
                  {source.config.label} · {t.kind}
                  {t.project ? " · " + t.project : ""}
                  {t.due ? " · " + t.due : ""}
                  {t.time ? " " + t.time : ""}
                  {t.minutes ? " · " + t.minutes + " min" : ""}
                </small>
                {!targetProject && suggestion.reason && isWork(t) && !copied && (
                  <div><small>
                    {suggestion.reason}
                    {suggestion.name && " · " + suggestion.name}
                  </small></div>
                )}
                {t.tags?.length && <small>{t.tags.map((tag) => "#" + tag).join(" ")}</small>}
                <div>{t.url ? <OutLink url={t.url}>{t.title}</OutLink> : <strong>{t.title}</strong>}</div>
                {t.detail && (
                  <small className={t.state === "failed" ? "st-warn" : t.state === "passed" ? "st-good" : ""}>
                    {t.detail}
                  </small>
                )}
              </div>
              {isWork(t) &&
                (copied ? (
                  <div className="st-tools">
                    <small>
                      {copied.follow && !copied.completedAt
                        ? relinkCandidate(copied, source, t) || !canFollow(source, t)
                          ? "Updates paused"
                          : "Following"
                        : "Copied"}
                    </small>
                    <button className="st-link" onClick={() => open(copied.id)}>
                      {differs ? "Review differences" : "Open copy"}
                    </button>
                  </div>
                ) : (
                  !selected && (
                    <div className="st-tools">
                      {previous && !previous.completedAt && (
                        <button className="st-link" onClick={() => open(previous.id)}>
                          Review earlier link
                        </button>
                      )}
                      <button
                        className="st-btn"
                        disabled={!tasks.data}
                        onClick={() => {
                          const external = externalTask.parse({ kind: source.config.source, key });
                          setDraft({
                            imported: {
                              external,
                              title: t.title,
                              tags: t.tags,
                              time: t.time,
                              minutes: t.minutes,
                              priority: t.priority,
                              description: [t.detail, t.url].filter(Boolean).join("\n"),
                            },
                            project: suggestion.name,
                            date: t.due ?? undefined,
                          });
                        }}
                      >
                        <ArrowDownToLine size={14} />
                        Copy to Tasks
                      </button>
                    </div>
                  )
                ))}
            </div>
          );
        })}
      </div>
      {!results.length && <p>No matching items.</p>}
      {results.length > limit && (
        <button className="st-link" onClick={() => more(limit + 25)}>
          Show more · {results.length - limit} remaining
        </button>
      )}
      {editable && <TaskEdit task={editable} close={() => open("")} />}
      {draft && <TaskEdit {...draft} close={() => setDraft(undefined)} />}
    </>
  );
}

function ClosedWork({ sources }: { sources: Connection[] }) {
  const { query, data, busy, save, error } = useTasks();
  const [notice, announce] = useState("");
  const [limit, more] = useState(8);
  const links = new Map(data.items.filter((t) => t.external).map((t) => [t.external!.key, t]));
  const matches = sources
    .flatMap((s) =>
      (s.data?.completions ?? []).flatMap((entry) => {
        const task = links.get(s.config.source + ":" + entry.key);
        if (!task) return [];
        const proof = proofFor(task, s, Date.now());
        return proof ? [{ task, proof, source: s }] : [];
      }),
    )
    .sort((a, b) => b.proof.at.localeCompare(a.proof.at));
  if (!sources.length) return null;
  return (
    <Panel title="Review completions">
      <Load query={query} />
      <ErrorLine error={error} />
      {notice && <p role="status">{notice}</p>}
      {matches.length ? (
        <small>
          Mark a local copy done at the reported time. This does not change the connected service.
        </small>
      ) : (
        query.data && (
          <small>
            No recent, confirmed matches for open local copies. Recurring tasks stay local. Refresh older
            sources to check again.
          </small>
        )
      )}
      {matches.slice(0, limit).map(({ task, source, proof }) => (
        <div key={task.id} className="st-row">
          <div className="grow">
            <button className="st-link" onClick={() => go("tasks", task.id)}>
              {task.title}
            </button>
            <small>
              {source.config.label} · {proof.kind === "review" ? "Merged" : "Completed"} {dateStamp(proof.at)}
            </small>
          </div>
          <button
            className="st-btn"
            disabled={busy}
            onClick={async () => {
              announce("");
              if (
                await save({
                  action: "complete",
                  id: task.id,
                  done: true,
                  proof: { sourceId: source.config.id, at: proof.at },
                })
              )
                announce("Marked “" + task.title + "” done locally.");
            }}
          >
            Complete locally
          </button>
        </div>
      ))}
      {matches.length > limit && (
        <button className="st-link" onClick={() => more(limit + 20)}>
          Show more matches
        </button>
      )}
    </Panel>
  );
}

export function ConnectedList({ focus }: { focus: string }) {
  const sources = useSources();
  const work = incoming(sources.data).filter((r) => isWork(r.item));
  const [selected, select] = useState("");
  const attached = active(sources.data).filter(
    (s) => externalTask.shape.kind.safeParse(s.config.source).success,
  );
  const filtered = work.filter(
    (r) =>
      (!selected || r.source.config.id === selected) && (!focus || externalKey(r.source, r.item) === focus),
  );
  return (
    <div className="st-stack">
      <Load query={sources} />
      <div className="st-between">
        {focus ? (
          <button className="st-link" onClick={() => go("tasks", "connected")}>
            All connected tasks
          </button>
        ) : (
          <label>
            Source
            <select value={selected} onChange={(e) => select(e.target.value)}>
              <option value="">All connected lists</option>
              {attached.map((s) => (
                <option key={s.config.id} value={s.config.id}>
                  {s.config.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="st-btn" onClick={() => go("integrations")}>
          Manage integrations
        </button>
      </div>
      {attached
        .filter((s) => !selected || selected === s.config.id)
        .map((s) => (
          <div key={s.config.id} className="st-source-line">
            <strong>{s.config.label}</strong>
            <SourceNote source={s} />
          </div>
        ))}
      <small>
        Read-only lists follow each connection’s refresh schedule. Copy an item to edit it locally. Review
        changes yourself or follow selected fields as sources refresh. Completion stays local.
      </small>
      {sources.data && <TodoistReview sources={sources.data} selected={selected} focus={focus}/>}
      {!focus && (
        <ClosedWork
          sources={attached.filter((s) => s.config.reviewClosed && (!selected || selected === s.config.id))}
        />
      )}
      {filtered.length > 0 ? (
        <SourceItems key={selected + focus} items={filtered} />
      ) : (
        sources.data && (
          <p>
            {focus
              ? "This item is no longer in the connected list."
              : "No open items. Check your sources in Integrations."}
          </p>
        )
      )}
    </div>
  );
}
export function TaskImport({ close }: { close: () => void }) {
  const query = useSources();
  const items = incoming(query.data).filter((r) => isWork(r.item));
  return (
    <Modal title="Connected tasks" close={close} wide>
      <div className="st-stack">
        <Load query={query} />
        {!!items.length ? (
          <>
            <p>Choose an item to copy. Changes stay local. Source dates are shown when available.</p>
            <SourceItems items={items} />
          </>
        ) : (
          query.data && (
            <Empty title="No open items from connected sources" icon={PlugZap}>
              Choose a task list, repository or local agent feed in Integrations to bring in work.
            </Empty>
          )
        )}
        <button
          className="st-btn"
          onClick={() => {
            close();
            go("integrations");
          }}
        >
          Manage integrations
        </button>
      </div>
    </Modal>
  );
}

export function InboxReports({ project }: { project?: string }) {
  const query = useSources();
  const { data, save, error, busy } = useTasks();
  const reports = incomingReports(active(query.data), data.reports).filter((r) => !project || r.project === project);
  if (!reports.length) return null;
  return (
    <Panel anchor={project ? "project-incoming" : undefined} title={"Incoming reports · " + reports.length}>
      <p>These files are read-only. Add a report to the review queue before approving its progress.</p>
      <ErrorLine error={error} />
      {reports.map((r, i) => {
        const known = data.projects?.some((p) => p.name === r.project);
        return (
          <Fold
            key={i}
            title={r.project + " · " + r.agent + " · " + r.percent + "% · " + dateStamp(r.observedAt)}
          >
            <p>{r.summary}</p>
            <ul className="st-evidence">
              {r.evidence.map((line, j) => (
                <li key={j}>{line}</li>
              ))}
            </ul>
            {!!r.blockers.length && <p className="st-warn">{r.blockers.join(" · ")}</p>}
            {known ? (
              <button
                disabled={busy}
                className="st-btn"
                onClick={async () => {
                  if (await save({ action: "propose", report: r })) go("projects", r.project);
                }}
              >
                Add for review
              </button>
            ) : (
              <p>Save a project with this name to review this report.</p>
            )}
          </Fold>
        );
      })}
    </Panel>
  );
}
