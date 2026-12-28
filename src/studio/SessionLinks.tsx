import { useMemo, useState } from "react";
import type { Reading } from "@shared/analytics";
import { providers, type Source, type Connections } from "@shared/connections";
import type { Planner } from "@shared/planner";
import { credentialText } from "@shared/credential-text";
import { sessionKeyFor, type SessionLink } from "@shared/session-link";
import { counted } from "@shared/wording";
import { usePlanner } from "./state";
import { ErrorLine, Modal } from "./ui";
import { usageJobs } from "@shared/usage-groups";

type Props = { rows: Reading[]; connections?: Connections; standalone?: boolean };
const sourceName = (source: string) =>
  Object.hasOwn(providers, source) ? providers[source as Source] : source;
type Confirmation = {
  link: SessionLink;
  revision: number;
} & ({ action: "remove" } | { action: "forget"; count: number } | { action: "associate"; target: Reading });
const scope = (l: SessionLink) => JSON.stringify([l.source, l.origin]);
const code = (text: string) => (credentialText(text) ? "Private session" : text);
const onDevice = (link: SessionLink) => !link.origin && link.source === "local";

export function missingSessionLinks(plan?: Planner, connections?: Connections) {
  if (!plan?.assignments.length || !connections) return 0;
  const ids = new Set(connections.sources.map((s) => s.config.id));
  return plan.assignments.reduce(
    (n, { data: l }) => n + Number(!onDevice(l) && (!l.origin || !ids.has(l.origin))),
    0,
  );
}

// Older workspaces stored only provider and session. Without the original
// connection ID it isn't safe to infer who owns a matching session. Keep
// those links available for review without applying them to current data.
export function SessionLinks({ rows, connections, standalone }: Props) {
  const { data, save, error, busy, setError } = usePlanner();
  const [pending, confirm] = useState<Confirmation>();
  const [filter, search] = useState("");
  const [limit, show] = useState(8);
  const [message, say] = useState("");
  const { saved, existing, choices, counts } = useMemo(() => {
    const readers = new Map(connections?.sources.map(({ config: c }) => [c.id, c]));
    const jobs = usageJobs(data, connections).labels;
    const existing = new Set<string>(),
      missing = new Set<string>();
    const counts = new Map<string, number>();
    const saved = data.assignments.map(({ data: link }) => {
      const config = link.origin ? readers.get(link.origin) : undefined;
      const manual = onDevice(link),
        detached = !manual && !config;
      const source = manual ? "Manual" : config?.label || sourceName(link.source);
      const status = manual
        ? "Local ledger"
        : config
          ? config.enabled
            ? "Connected"
            : "Paused"
          : !link.origin
            ? "Older link"
            : connections
              ? "Source removed"
              : "Checking source";
      const job = link.jobId ? jobs.get(link.jobId) : undefined;
      const target = [link.project, job || (link.jobId ? "Unavailable automation" : "")]
        .filter(Boolean)
        .join(" · ");
      const group = scope(link);
      counts.set(group, (counts.get(group) ?? 0) + 1);
      existing.add(sessionKeyFor(link));
      if (detached) missing.add(JSON.stringify([link.source, link.session]));
      return { link, detached, source, status, target, jobMissing: !!link.jobId && !job };
    });
    const choices = new Map<string, Map<string, Reading>>();
    if (missing.size)
      for (const row of rows) {
        if (!row.origin || !row.session || row.conflict || row.assignmentConflict?.length) continue;
        const key = JSON.stringify([row.source, row.session]);
        if (!missing.has(key)) continue;
        const group = choices.get(key) ?? new Map<string, Reading>();
        const prior = group.get(row.origin);
        if (!prior || prior.at < row.at) group.set(row.origin, row);
        choices.set(key, group);
      }
    return {
      saved: saved.sort((a, b) => Number(b.detached) - Number(a.detached)),
      existing,
      choices,
      counts,
    };
  }, [data, connections, rows]);
  if (!saved.length)
    return message || standalone ? <small role="status">{message || "No saved session links."}</small> : null;
  const Wrapper = standalone ? "section" : "details";
  const q = filter.trim().toLowerCase();
  const found = q
    ? saved.filter((s) =>
        [s.source, s.status, s.target, code(s.link.session)].some((v) => v.toLowerCase().includes(q)),
      )
    : saved;
  const groupStarts = new Set<string>();
  const ask = (action: Confirmation) => {
    setError("");
    say("");
    confirm(action);
  };
  async function apply(c: Confirmation) {
    const { link, revision } = c;
    let ok = false;
    if (c.action === "associate") {
      const origin = c.target.origin;
      if (
        !origin ||
        !connections?.sources.some((s) => s.config.id === origin && s.config.enabled) ||
        !choices.get(JSON.stringify([link.source, link.session]))?.has(origin)
      ) {
        setError("The chosen source changed. Review the saved link again.");
        return;
      }
      ok = await save({ action: "assignments", data: { ...link, origin } }, revision);
    } else if (c.action === "remove")
      ok = await save({ action: "remove", collection: "assignments", id: link.id }, revision);
    else
      ok = await save(
        {
          action: "forgetAssignments",
          origin: link.origin,
          source: link.source,
          id: link.id,
          count: c.count,
        },
        revision,
      );
    if (ok) {
      say(
        c.action === "associate" ? "Saved link assigned to this connection." : "Removed from this workspace.",
      );
      confirm(undefined);
    }
  }
  const cancel = () => {
    setError("");
    confirm(undefined);
  };
  return (
    <Wrapper className={standalone ? "session-link-view" : "st-fold session-link-view"}>
      {!standalone && <summary>Saved session links · {saved.length}</summary>}
      <div className="st-stack">
        <small>
          Links to removed sources and older links stay inactive until you confirm a match. Removing them here
          leaves existing backups intact.
        </small>
        {saved.length > 8 && (
          <input
            type="search"
            aria-label="Find a saved link"
            placeholder="Search sources, sessions or projects"
            value={filter}
            onChange={(e) => {
              search(e.target.value);
              show(8);
            }}
          />
        )}
        {message && <small role="status">{message}</small>}
        {!found.length && <small>No matching links.</small>}
        {found.slice(0, limit).map(({ link, source, status, target, detached, jobMissing }) => {
          const group = scope(link);
          const startsGroup = !groupStarts.has(group);
          groupStarts.add(group);
          const revision = data.revision;
          const count = counts.get(scope(link))!;
          const candidates = detached
            ? Array.from(choices.get(JSON.stringify([link.source, link.session]))?.values() ?? [])
            : [];
          return (
            <div key={link.id} className="st-row">
              <div className="grow sl-assignment">
                <strong>{target}</strong>
                <small>
                  {source} · {status} {detached && link.origin ? " · " + link.origin.slice(0, 8) : ""}
                </small>
                <small>Session {code(link.session)}</small>
                <div className="st-tools">
                  {candidates.map((r) =>
                    existing.has(r.sessionKey) ? (
                      <small key={r.origin}>{r.label} already has a link.</small>
                    ) : jobMissing ? (
                      <small key={r.origin}>
                        The automation is unavailable. Assign the current session instead.
                      </small>
                    ) : (
                      <button
                        key={r.origin}
                        type="button"
                        className="st-link"
                        onClick={() => ask({ action: "associate", link, revision, target: r })}
                      >
                        Use for {r.label} · {r.origin!.slice(0, 8)}
                      </button>
                    ),
                  )}
                  <button
                    type="button"
                    className="st-link"
                    onClick={() => ask({ action: "remove", link, revision })}
                  >
                    Remove link
                  </button>
                  {detached && connections && count > 1 && startsGroup && (
                    <button
                      type="button"
                      className="st-link"
                      onClick={() => ask({ action: "forget", count, link, revision })}
                    >
                      Remove {counted(count, "link")} for this source
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {found.length > limit && (
          <button type="button" className="st-link" onClick={() => show((n) => n + 25)}>
            Show more links
          </button>
        )}
      </div>
      {pending && (
        <Modal
          title={pending.action === "associate" ? "Confirm session match" : "Remove saved links?"}
          close={cancel}
          busy={busy}
        >
          <div className="st-stack">
            {pending.action === "associate" ? (
              <>
                <p>
                  Check that {pending.target.label} · {pending.target.origin?.slice(0, 8)} owns this session.
                  Two sources can reuse the same ID.
                </p>
                <strong>
                  {pending.target.provider} · {pending.target.model} · {pending.target.day}
                </strong>
                <small>
                  This applies the saved assignment to all records in this session on that connection.
                </small>
              </>
            ) : pending.action === "forget" ? (
              <p>
                Remove all {pending.count}{" "}
                {pending.link.origin
                  ? "links for the removed connection " + pending.link.origin.slice(0, 8)
                  : "older links without a connection ID"}{" "}
                from {sourceName(pending.link.source)}, including any outside this search. Other sources and
                existing backups stay unchanged.
              </p>
            ) : (
              <p>
                The original usage stays available when the source is connected. Existing backups stay
                unchanged.
              </p>
            )}
            {pending.action !== "forget" && (
              <small>
                Session {code(pending.link.session)} · {pending.link.project || "Automation"}
              </small>
            )}
            <ErrorLine error={error} />
            <div className="st-tools">
              <button
                type="button"
                className="st-btn primary"
                disabled={busy}
                onClick={() => void apply(pending)}
              >
                {pending.action === "associate"
                  ? "Confirm assignment"
                  : pending.action === "forget"
                    ? "Remove these links"
                    : "Remove this link"}
              </button>
              <button type="button" className="st-btn" disabled={busy} onClick={cancel}>
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      )}
    </Wrapper>
  );
}
