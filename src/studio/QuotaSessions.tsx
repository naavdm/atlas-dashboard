import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FolderPlus, Undo2 } from "lucide-react";
import { quotaAssignment, undoQuotaAssignment } from "@shared/quota-assignment";
import type { quotaActivity } from "@shared/quota-activity";
import type { SessionLink } from "@shared/session-link";
import type { QuotaProvider } from "./quota-boundary";
import { usePlanner, useTasks } from "./state";
import { QuotaNewProject } from "./QuotaNewProject";
import { ErrorLine, Load } from "./ui";

type Draft = {
  session: string;
  id: string;
  project: string;
  revision: number;
  tasks: number;
  creating?: boolean;
  created?: string;
};

export function useQuotaWriter() {
  const planner = usePlanner();
  const tasks = useTasks();
  return { ...planner, tasks, busy: planner.busy || tasks.busy };
}

export function QuotaSessions({ items, origin, provider, writer }: {
  items: ReturnType<typeof quotaActivity>["items"];
  origin: string;
  provider: QuotaProvider;
  writer: ReturnType<typeof useQuotaWriter>;
}) {
  const { data, busy, save, error, setError } = writer;
  // The dialog owns the write lock. Errors belong to one reader and interval.
  useLayoutEffect(() => { setError(""); }, [setError]);
  const tasks = writer.tasks.query;
  const picker = useId();
  const projects = (tasks.data?.projects ?? []).filter((p) => !p.archived);
  const links = useMemo(() => {
    const bySession = new Map<string, SessionLink>();
    for (const { data: link } of data.assignments)
      if (link.origin === origin && link.source === provider) bySession.set(link.session, link);
    return bySession;
  }, [data.assignments, provider, origin]);
  const [draft, edit] = useState<Draft>();
  const [receipts, setReceipts] = useState(new Map<string, SessionLink>());
  const [notice, announce] = useState<{ session: string; text: string }>();
  const list = useRef<HTMLUListElement>(null);
  const restore = useRef("");
  useLayoutEffect(() => {
    if (!restore.current || busy) return;
    const target = Array.from(list.current?.querySelectorAll<HTMLButtonElement>("button[data-session]") ?? [])
      .find((button) => button.dataset.session === restore.current);
    target?.focus();
    restore.current = "";
  }, [busy, draft, receipts]);

  function finish(session: string, saved?: SessionLink) {
    restore.current = session;
    edit(undefined);
    setError("");
    setReceipts((previous) => {
      const next = new Map(previous);
      if (saved) next.set(session, saved);
      else next.delete(session);
      return next;
    });
    announce({ session, text: saved ? "Session linked to " + saved.project + "." : "Project link undone." });
  }

  // Refreshes can move a session outside the visible page, or another
  // window can link it. A vanished editor must never lock the remaining rows.
  useLayoutEffect(() => {
    if (!busy && draft && (links.get(draft.session)?.project ||
        !items.some((item) => item.session === draft.session && !item.project))) {
      edit(undefined);
      announce({ session: "", text: "Session activity changed. Review the current links." });
    }
  }, [busy, draft, items, links]);

  const stale = draft && (draft.revision !== data.revision || draft.tasks !== tasks.data?.revision);
  const choice = projects.find((p) => p.name === draft?.project);
  function cancel(session: string) {
    restore.current = session;
    edit(undefined);
    setError("");
  }
  async function assign() {
    if (!draft || !choice || stale || tasks.isError || busy) return;
    const { session, revision, id } = draft;
    const change = quotaAssignment({ source: provider, origin, session }, links.get(session), choice, id);
    if (change && await save(change, revision)) finish(session, change.data);
  }

  // One control per session, even when a Claude session spans several models.
  const offered = new Set<string>();
  const hasUnlinked = items.some((item) => item.session && !item.project && !links.get(item.session)?.project);
  return (
    <>
      <ul className="qa-rows" aria-label="Session activity" ref={list}>
        {items.map((item, index) => {
          const { session, project } = item;
          const current = links.get(session);
          const saved = receipts.get(session);
          const undo = saved && undoQuotaAssignment(saved, current);
          const offer = session && !offered.has(session) && (undo || (!project && !current?.project));
          if (offer) offered.add(session);
          const editing = offer && draft?.session === session;
          const action = undo ? "Undo" : projects.length ? "Assign project" : "Create project";
          return (
            <li key={JSON.stringify([session, item.model, index])}>
              <div>
                <strong>{project || "Unassigned"}</strong>
                <small>{[item.model, item.agent, item.automation && "Automation · " + item.automation]
                  .filter(Boolean).join(" · ") || "No model or agent recorded"}</small>
                {session && <small>Session {session}</small>}
              </div>
              <span>{item.tokens !== undefined ? item.tokens.toLocaleString() + " tokens" :
                provider === "codex" ? "Updated" : "Unknown"}</span>
              {offer && !editing && (undo || tasks.isSuccess) && (
                <button type="button" className="st-link qa-link" data-session={session}
                  disabled={busy || !!draft}
                  aria-label={action + " for session " + session}
                  onClick={async () => {
                    setError("");
                    announce(undefined);
                    if (undo) {
                      if (await save(undo, data.revision)) finish(session);
                    } else if (tasks.data) {
                      writer.tasks.setError("");
                      edit({ session, id: crypto.randomUUID(), project: "", revision: data.revision,
                        tasks: tasks.data.revision, creating: !projects.length });
                    }
                  }}>
                  {undo ? <Undo2 size={15} /> : <FolderPlus size={15} />} {action}
                </button>
              )}
              {editing && draft?.creating && (
                <QuotaNewProject tasks={writer.tasks} revision={draft.tasks} stale={!!stale && !busy}
                  cancel={() => {
                    if (projects.length && !stale) edit({ ...draft, creating: false });
                    else cancel(session);
                  }}
                  created={(name) => {
                    // A project save advances the tasks revision once. Keep the
                    // original planner revision to detect concurrent link edits.
                    edit({ ...draft, creating: false, project: name, created: name, tasks: draft.tasks + 1 });
                  }} />
              )}
              {editing && draft && !draft.creating && (
                <section className="qa-editor" aria-label="Assign session">
                  <div className="st-between">
                    <label htmlFor={picker}>Session project</label>
                    <button type="button" className="st-link" disabled={busy || stale || tasks.isError}
                      onClick={() => {
                        setError("");
                        writer.tasks.setError("");
                        edit({ ...draft, creating: true });
                      }}>New project</button>
                  </div>
                  <select id={picker} autoFocus disabled={busy || stale} value={draft.project}
                    onChange={(e) => edit({ ...draft, project: e.target.value })}>
                    <option value="">Choose a project</option>
                    {projects.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
                  </select>
                  {draft.created && !stale && (
                    <small role="status" className="st-good">{draft.created} saved. Cancelling keeps the project.</small>
                  )}
                  <small>Applies to this entire session across all dates and reports. Automation links stay in place.</small>
                  <ErrorLine error={stale ? "Your workspace changed. Cancel and choose the project again." : error} />
                  <div className="st-tools">
                    <button type="button" className="st-btn primary" disabled={!choice || stale || busy || tasks.isError}
                      onClick={assign}>{busy ? "Linking…" : "Link project"}</button>
                    <button type="button" className="st-link" disabled={busy}
                      onClick={() => cancel(session)}>Cancel</button>

                  </div>
                </section>
              )}
              {offer && !editing && notice?.session === session && <small className="qa-notice st-good" role="status">{notice.text}</small>}
            </li>
          );
        })}
      </ul>
      {hasUnlinked && <Load query={tasks} />}
      {!error && notice?.session === "" && <small role="status">{notice.text}</small>}
      {!draft && <ErrorLine error={error} />}
    </>
  );
}
