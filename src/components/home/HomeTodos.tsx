import { useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronRight, ListChecks, Plus, Trash2, X } from "lucide-react";
import { workspaceRequest, WorkspaceRequestError } from "../../api/workspace";
import { localDate } from "../../lib/atlas-home";
import { todosSchema, type Todo, type TodoCommand } from "@shared/todos";
import { useChoices } from "./widget-options";
import "./todos.css";

type View = "open" | "done" | "projects";
type Draft = Pick<Todo, "title" | "project" | "dueDate" | "id"> & { creating: boolean; revision: number };
type Change<T = TodoCommand> = T extends TodoCommand ? Omit<T, "expectedRevision" | "requestId"> : never;

function dueLabel(date: string, today: string) {
  if (date === today) return "Today";
  return new Date(date + "T12:00:00").toLocaleDateString(undefined, {
    month: "short", day: "numeric", ...(date.slice(0,4) === today.slice(0,4) ? {} : {year:"numeric"}),
  });
}

function summarize(items: Todo[], today: string) {
  const groups = new Map<string, { name: string; total: number; done: number; late: number }>();
  for (const task of items) {
    const row = groups.get(task.project) ?? { name: task.project, total: 0, done: 0, late: 0 };
    row.total++;
    if (task.completedAt) row.done++;
    else if (task.dueDate && task.dueDate < today) row.late++;
    groups.set(task.project, row);
  }
  return [...groups.values()].sort((a,b) => b.late - a.late || a.name.localeCompare(b.name));
}

export function HomeTodos({companyId, now}: {companyId: string; now: number}) {
  const [start] = useChoices("todos");
  return <TodoPanel key={companyId + start} companyId={companyId} now={now}
    initial={start === "projects" ? "projects" : "open"}/>;
}

function TodoPanel({ companyId, now, initial }: {companyId: string; now: number; initial: View}) {
  const listId = useId();
  const key = ["atlas-home", "todos", companyId];
  const endpoint = "/atlas/owner/todos/" + encodeURIComponent(companyId);
  const cache = useQueryClient();
  const [view, setView] = useState<View>(initial);
  const [filter, setFilter] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState("");
  const pending = useRef<{ signature: string; requestId: string; expectedRevision: number } | null>(null);
  const query = useQuery({
    queryKey: key, queryFn: async () => todosSchema.parse(await workspaceRequest(endpoint)),
    refetchInterval: 30_000, retry: false,
  });
  const state = query.data;
  const items = state?.items ?? [];
  const today = localDate(now, Intl.DateTimeFormat().resolvedOptions().timeZone);
  const projects = summarize(items, today);
  const suggestions = new Set([...(state?.projects ?? []).map(p => p.name), ...projects.map(p => p.name)]);
  const active = projects.some(p => p.name === filter) ? filter : null;
  const subset = active === null ? items : items.filter(t => t.project === active);
  const completed = subset.filter(t => t.completedAt).sort((a,b) => b.completedAt!.localeCompare(a.completedAt!));
  const open = subset.filter(t => !t.completedAt).sort((a,b) => (a.dueDate ?? "z").localeCompare(b.dueDate ?? "z"));
  const rows = view === "done" ? completed : open;

  function edit(task?: Todo) {
    if (!state) return;
    setConfirm(false);
    setWarning("");
    setDraft({ creating: !task, id: task?.id ?? crypto.randomUUID(), revision: state.revision,
      title: task?.title ?? "", project: task?.project ?? active ?? "", dueDate: task?.dueDate ?? null });
  }

  async function save(change: Change) {
    if (busy || !state) return;
    setBusy(true);
    setWarning("");
    const signature = JSON.stringify(change);
    if (pending.current?.signature !== signature) {
      pending.current = { signature, requestId: crypto.randomUUID(),
        expectedRevision: draft && !draft.creating ? draft.revision : state.revision };
    }
    const { requestId, expectedRevision } = pending.current;
    try {
      const result = todosSchema.parse(await workspaceRequest(endpoint, "POST", { ...change, requestId, expectedRevision }));
      await cache.cancelQueries({ queryKey: key });
      cache.setQueryData(key, result);
      pending.current = null;
      if (change.action === "create" || change.action === "edit") {
        const updated = result.items.find(t => t.id === change.id);
        setView(updated?.completedAt ? "done" : "open");
        if (updated?.project !== active) setFilter(null);
      }
      setDraft(null);
    } catch (error) {
      if (error instanceof WorkspaceRequestError && error.status < 500) pending.current = null;
      setWarning(error instanceof WorkspaceRequestError ? error.message : "Couldn’t confirm the change. Check the list and retry.");
      await cache.invalidateQueries({queryKey:key});
    } finally { setBusy(false); }
  }

  const stale = draft && !draft.creating && state && draft.revision !== state.revision;
  return <section className="home-panel tasks-panel" aria-label="To-dos">
    <header className="home-panel-heading">
      <h2><ListChecks size={18} aria-hidden/> To-dos</h2>
      {!draft && <button className="task-add" aria-label="Add to-do" disabled={busy || !state} onClick={() => edit()}>
        <Plus size={16}/> Add
      </button>}
    </header>
    {query.isPending && <p>Loading tasks…</p>}
    {query.isError && <p role="alert">Couldn’t refresh tasks. <button onClick={() => void query.refetch()}>Retry</button></p>}
    {warning && <p role="alert">{warning}</p>}
    {draft ? <form className="task-form" onKeyDown={e => {
      if (e.key === "Escape" && !busy) setDraft(null);
    }} onSubmit={e => {
      e.preventDefault();
      if (confirm || stale || !draft.title.trim()) return;
      const { id, title, project, dueDate } = draft;
      void save({action: draft.creating ? "create" : "edit", id, title, project, dueDate});
    }}>
      <label>Task<input disabled={busy || confirm} autoFocus required maxLength={160} value={draft.title} placeholder="What needs doing?"
        onChange={e => setDraft({...draft,title:e.target.value})}/></label>
      <div className="task-fields">
        <label>Project<input disabled={busy || confirm} list={listId} maxLength={48} placeholder="Optional" value={draft.project}
          onChange={e => setDraft({...draft, project:e.target.value})}/></label>
        <datalist id={listId}>{[...suggestions].filter(Boolean).map(name => <option key={name} value={name}/>)}</datalist>
        <label>Due date<input disabled={busy || confirm} type="date" min="2000-01-01" max="2199-12-31" value={draft.dueDate ?? ""}
          onChange={e => setDraft({...draft,dueDate:e.target.value || null})}/></label>
      </div>
      {stale && <p role="alert">The list changed. Cancel and reopen this task before editing it.</p>}
      <div className="task-actions">
        {confirm ? <>
          <span>Delete this task?</span>
          <button type="button" disabled={busy} onClick={() => setConfirm(false)}>Keep</button>
          <button type="button" className="remove" disabled={busy || !!stale}
            onClick={() => void save({action:"remove",id:draft.id})}>Delete</button>
        </> : <>
          {!draft.creating && <button type="button" className="remove" aria-label="Delete task" disabled={busy || !!stale}
            onClick={() => setConfirm(true)}><Trash2 size={16}/></button>}
          <button type="button" disabled={busy} onClick={() => {setDraft(null); setWarning("");}}>Cancel</button>
          <button className="task-add" type="submit" disabled={busy || !!stale || !draft.title.trim()}>
            {busy ? "Saving…" : draft.creating ? "Add task" : "Save"}
          </button>
        </>}
      </div>
    </form> : state && <>
      <div className="task-views" role="group" aria-label="To-do views">
        {(["open","done","projects"] as const).map(v =>
          <button key={v} aria-pressed={view === v} onClick={() => {
            if (v === "projects") setFilter(null);
            setView(v);
          }}>{v === "open" ? "Open " + open.length : v === "done" ? "Done " + completed.length : "Projects"}</button>)}
      </div>
      {active !== null && <button className="task-filter" aria-label="Clear project filter" onClick={() => setFilter(null)}>
        {active || "No project"} <X size={14}/>
      </button>}
      <div className="task-list">
        {view === "projects" ? projects.map(p => <button key={p.name} className="task-project"
          onClick={() => {setFilter(p.name); setView(p.done === p.total ? "done" : "open");}}>
          <span>{p.name || "No project"}</span><small>{p.done} / {p.total} done</small>
          <span className="task-track"><span style={{width:100*p.done/p.total+"%"}}/></span>
          {p.late > 0 && <small className="task-late">{p.late} overdue</small>}
        </button>) : rows.map(t => <div key={t.id} className="task-row">
          <button role="checkbox" aria-checked={!!t.completedAt} aria-label={t.title} disabled={busy}
            onClick={() => void save({action:"complete", id:t.id, done:!t.completedAt})}>
            <span>{t.completedAt && <Check size={15}/>}</span>
          </button>
          <button className="task-edit" aria-label={"Edit " + t.title} disabled={busy} onClick={() => edit(t)}>
            <span>{t.title}</span>
            {(t.project || t.dueDate) && <small>{t.project}{t.project && t.dueDate && " · "}
              {t.dueDate && <time dateTime={t.dueDate} className={!t.completedAt && t.dueDate < today ? "task-late" : ""}>
                {!t.completedAt && t.dueDate < today && "Overdue · "}{dueLabel(t.dueDate, today)}
              </time>}
            </small>}
            <ChevronRight size={14} aria-hidden/>
          </button>
        </div>)}
        {!(view === "projects" ? projects : rows).length && <div className="task-empty">
          {view === "done" ? "Completed tasks will appear here." : view === "projects" ? "Add a task with a project to see its progress." :
            completed.length ? "All caught up." : "What’s next?"}
          {view !== "done" && <button onClick={() => edit()}><Plus size={15}/> Add a task</button>}
        </div>}
      </div>
    </>}
  </section>;
}
