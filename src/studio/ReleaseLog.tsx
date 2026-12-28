import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Download, Pencil, Plus } from "lucide-react";
import { credentialText, credentialWarning } from "@shared/credential-text";
import {
  captureRelease,
  localReleases,
  releaseKey,
  releaseInput,
  type ReleaseEvidence,
  type ReleaseRecord,
} from "@shared/project-releases";
import type { Project } from "@shared/projects";
import { strategies } from "@shared/tracking";
import { counted } from "@shared/wording";
import { useStudio, useTasks, dateStamp, dayLabel } from "./state";
import { SaveForm, ErrorLine, FormActions, Modal } from "./ui";
import { download } from "./analytics";
import { useUnfinishedDraft } from "./PasteTasks";

const score = (s: ReleaseEvidence) => (s.percent === null ? "No percentage" : s.percent + "%");
const ratio = ({ done, total }: { done: number; total: number }) => done + " / " + total;
function evidenceText(s: ReleaseEvidence) {
  return [
    score(s) + " · " + strategies[s.method],
    s.basis,
    s.tasks.total && !/\btasks?\b/.test(s.basis) ? "Tasks " + ratio(s.tasks) : "",
    s.milestones.total && !/\bmilestones?\b/.test(s.basis) ? "Milestones " + ratio(s.milestones) : "",
    s.points.total !== s.milestones.total && !/\bpoints?\b/.test(s.basis) ? "Points " + ratio(s.points) : "",
    s.missing.length ? "Missing · " + s.missing.join(", ") : "",
    s.reportAt ? "Approved observation · " + s.reportAt : "",
    s.repositoryAt ? "GitHub counts · " + s.repositoryAt : "",
  ].filter(Boolean);
}
function Evidence({ data, now = false }: { data: ReleaseEvidence; now?: boolean }) {
  const [title, basis, ...details] = evidenceText(data);
  return (
    <div className="st-stack st-inset">
      <strong>{title}</strong>
      <small>{basis}</small>
      {details.length > 0 && <small>{details.join(" · ")}</small>}
      <small>
        {now
          ? "Progress is recorded when you save, even for an earlier release date."
          : "Progress captured " + dateStamp(data.at)}
      </small>
    </div>
  );
}
function downloadLog(project: string, rows: ReleaseRecord[]) {
  const text = [
    project + " · Local release log",
    "Dates were entered manually. Progress reflects the snapshot time, independently of the release date.",
    ...rows.map((r) =>
      [
        r.day + " · " + r.title,
        r.notes,
        "Snapshot · " + r.recorded.at,
        ...evidenceText(r.recorded),
        r.recorded.target ? "Project target at snapshot · " + r.recorded.target : "",
      ]
        .filter(Boolean)
        .join("\n"),
    ),
  ].join("\n\n");
  download("atlas-release-log.txt", text, "text/plain;charset=utf-8");
}

type Draft = { record?: ReleaseRecord; title: string; notes: string; day: string; original: string };
const identity = (s: ReleaseEvidence) => JSON.stringify({ ...s, at: undefined });

export function ReleaseLog({
  original,
  entry,
  close,
}: {
  original: Project;
  entry?: string;
  close: () => void;
}) {
  const { today, timeZone, now } = useStudio();
  const { data, save, busy, error, setError } = useTasks();
  const p = data.projects?.find((candidate) =>
    original.id ? candidate.id === original.id : candidate.name === original.name,
  );
  const rows = useMemo(() => localReleases(p ?? original, data.releases), [p, original, data.releases]);
  const [more, limit] = useState(12);
  const [draft, edit] = useState<Draft>();
  const [notice, describe] = useState("");
  const [highlight, show] = useState(entry);
  const [discard, ask] = useState(false);
  const snapshot = useMemo(
    () => captureRelease(p ?? original, data.items, data.reports, new Date(now).toISOString()),
    [p, original, data.items, data.reports, now],
  );
  const changed = !!draft && !draft.record && draft.original !== identity(snapshot);
  const conflict =
    !!draft?.record &&
    JSON.stringify(rows.find((r) => r.id === draft.record!.id)) !== JSON.stringify(draft.record);
  const create = useRef<HTMLButtonElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const editing = !!draft;
  useLayoutEffect(() => {
    (editing ? titleField.current : create.current)?.focus();
  }, [editing]);
  const [edited, dirty] = useState(false);
  useUnfinishedDraft(edited);
  const editRow = (record?: ReleaseRecord) => {
    describe("");
    setError("");
    dirty(false);
    const current = p?.release ?? "";
    edit({
      record,
      day: record?.day ?? today,
      notes: record?.notes ?? "",
      title: record?.title ?? (rows.some((r) => releaseKey(r.title) === releaseKey(current)) ? "" : current),
      original: identity(snapshot),
    });
  };
  function back() {
    if (!draft) return close();
    edit(undefined);
    ask(false);
    dirty(false);
    setError("");
  }
  function exit() {
    if (edited) return ask(true);
    back();
  }
  async function submit(remove = false) {
    if (!draft || !p || conflict || changed || busy) return;
    const project = { projectId: p.id, projectName: p.name };
    if (remove) {
      if (!draft.record) return;
      if (await save({ action: "removeRelease", releaseId: draft.record.id, ...project }, data.revision)) {
        back();
        describe("Removed the local release entry.");
        show(undefined);
      }
      return;
    }
    const result = releaseInput.safeParse({ title: draft.title, notes: draft.notes, day: draft.day });
    if (!result.success)
      return setError(
        credentialText(draft.title) || credentialText(draft.notes)
          ? credentialWarning
          : "Check the version, release date and notes.",
      );
    const entry = result.data;
    const common = { entry, ...project, timeZone };
    if (
      await save(
        draft.record
          ? { action: "editRelease", releaseId: draft.record.id, ...common }
          : { action: "logRelease", ...common },
        data.revision,
      )
    ) {
      describe(
        draft.record
          ? "Updated the entry. Original measurements preserved."
          : "Saved in this project. Nothing was published.",
      );
      show(draft.record?.id);
      back();
    }
  }
  const visible = rows.slice(0, more);
  if (highlight) {
    const focus = rows.find((r) => r.id === highlight);
    if (focus && !visible.includes(focus)) visible.unshift(focus);
  }
  return (
    <Modal
      title={draft ? (draft.record ? "Edit release" : "Record release") : "Release log"}
      close={exit}
      busy={busy}
    >
      <div className="st-stack">
        <div className="st-between">
          <strong>{p?.name ?? original.name}</strong>
          {draft ? (
            <button className="st-link" type="button" onClick={exit} disabled={busy}>
              <ArrowLeft size={15} /> Back to log
            </button>
          ) : (
            <small>{counted(rows.length, "release")}</small>
          )}
        </div>
        {!p && <p role="alert">This project is unavailable. Copy any unsaved notes before closing.</p>}
        {draft ? (
          <SaveForm busy={busy}
            className="st-stack"
            onChange={() => dirty(true)}
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="st-fields">
              <label>
                Release name
                <input
                  data-focus
                  ref={titleField}
                  required
                  maxLength={72}
                  value={draft.title}
                  placeholder="Version or name"
                  onChange={(e) => edit({ ...draft, title: e.target.value })}
                />
              </label>
              <label>
                Release date
                <input
                  required
                  type="date"
                  min="2000-01-01"
                  max={today}
                  value={draft.day}
                  onChange={(e) => edit({ ...draft, day: e.target.value })}
                />
              </label>
            </div>
            <label>
              Release notes
              <textarea
                aria-label="Release notes"
                rows={4}
                maxLength={1800}
                placeholder="What changed? (optional)"
                value={draft.notes}
                onChange={(e) => edit({ ...draft, notes: e.target.value })}
              />
            </label>
            <Evidence data={draft.record?.recorded ?? snapshot} now={!draft.record} />
            {changed && (
              <div role="alert" className="st-stack">
                <small>Progress changed in another window. Check the latest numbers before saving.</small>
                <button
                  className="st-btn"
                  type="button"
                  onClick={() => {
                    edit({ ...draft, original: identity(snapshot) });
                    setError("");
                  }}
                >
                  Use updated numbers
                </button>
              </div>
            )}
            {conflict && (
              <small role="alert">
                This entry changed in another window. Copy your notes and reopen it to see the current
                version.
              </small>
            )}
            <FormActions
              message="Remove this entry and its saved measurements from the log?"
              busy={busy}
              disabled={!p || conflict || changed}
              error={error}
              save={draft.record ? "Save changes" : "Save release"}
              remove={p && draft.record && !conflict ? () => void submit(true) : undefined}
            />
          </SaveForm>
        ) : (
          <>
            <p>
              Keep a local record of what shipped. Atlas leaves your project status and repositories
              unchanged.
            </p>
            <div className="st-tools">
              <button
                type="button"
                data-focus
                ref={create}
                className="st-btn primary"
                disabled={!p}
                onClick={() => editRow()}
              >
                <Plus size={15} /> Record release
              </button>
              {rows.length > 0 && (
                <button
                  type="button"
                  className="st-link"
                  title="Download a plain text file with release notes and progress snapshots"
                  aria-description="Plain text file with release notes and progress snapshots"
                  onClick={() => downloadLog(p?.name ?? original.name, rows)}
                >
                  <Download size={15} /> Export log
                </button>
              )}
            </div>
            {!!notice && <p role="status">{notice}</p>}
            <ErrorLine error={error} />
            {visible.map((r) => (
              <details key={r.id} className="st-fold" open={r.id === highlight || undefined}>
                <summary style={{ overflowWrap: "anywhere" }}>
                  {r.title} · {dayLabel(r.day, true)}
                </summary>
                <div className="st-stack">
                  {r.notes && <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{r.notes}</p>}
                  <Evidence data={r.recorded} />
                  <button type="button" className="st-link" disabled={!p} onClick={() => editRow(r)}>
                    <Pencil size={15} /> Edit entry
                  </button>
                </div>
              </details>
            ))}
            {rows.length > more && (
              <button type="button" className="st-link" onClick={() => limit(more + 24)}>
                Show older releases
              </button>
            )}
          </>
        )}
        {discard && (
          <Modal compact title="Discard release edits?" close={() => ask(false)}>
            <footer className="st-actions">
              <button type="button" className="st-btn" onClick={() => ask(false)}>
                Keep editing
              </button>
              <button type="button" className="st-btn danger" onClick={back}>
                Discard edits
              </button>
            </footer>
          </Modal>
        )}
      </div>
    </Modal>
  );
}
