import { useDraftProject, usePlannerDraft } from "./DraftGuard";
import { sameNote } from "@shared/note-file";
import { credentialText, credentialWarning } from "@shared/credential-text";
import { NoteFiles, NotePicker } from "./NoteFiles";
import { useState } from "react";
import { Bookmark, FileText, Minus, Pencil, Pin, Plus, Search, SlidersHorizontal } from "lucide-react";
import { type Item, safeLink } from "@shared/planner";
import { useStudio, usePlanner, useTodoData, dateStamp, go, fmt } from "./state";
import {
  SaveForm,
  Panel,
  ColorPicker,
  Empty,
  ErrorLine,
  FormActions,
  Load,
  Modal,
  OutLink,
  ProjectField,
  Segments,
  Title,
  palette,
} from "./ui";
import { QuickNote } from "../components/home/UtilityWidgets";
import { storageKey } from "../components/home/home-layout";
import type { RouteProps } from "./Navigation";

const names = { notes: "Note", links: "Bookmark", counters: "Counter" };
type Kind = keyof typeof names;
type Draft = { kind: Kind; item?: Item<Kind>; project?: string; decision?: boolean; title?: string; markdown?: string };
export function RecordEdit({ draft, close }: { draft: Draft; close: () => void }) {
  const { kind, item } = draft;
  const { data, save, busy, error, setError } = usePlanner();
  const todos = useTodoData();
  const { revision, conflict } = usePlannerDraft(data, kind, item, close, () => setError(""));
  const [id] = useState(() => item?.id ?? crypto.randomUUID());
  const [title, name] = useState(item?.title ?? draft.title ?? "");
  const [color, tint] = useState<Item<Kind>["color"]>(item?.color ?? "ocean");
  const [body, write] = useState(item && "body" in item ? item.body : (draft.markdown ?? ""));
  const projectChoice = useDraftProject(
    item && "project" in item ? item.project : (draft.project ?? ""),
    todos.data,
  );
  const { name: project, select } = projectChoice;
  const [pinned, pin] = useState(item && "pinned" in item ? item.pinned : false);
  const [decision, markDecision] = useState(
    item ? !!("decision" in item && item.decision) : !!draft.decision,
  );
  const [url, setUrl] = useState(item && "url" in item ? item.url : "");
  const [unit, setUnit] = useState(item && "unit" in item ? item.unit : "");
  const [value, setValue] = useState(item && "value" in item ? item.value : 0);
  const [target, setTarget] = useState(item && "target" in item ? item.target : null);
  async function submit() {
    if (conflict || busy || projectChoice.blocked) return;
    const base = { title, color, id };
    if (draft.markdown !== undefined) {
      if ([title, project, body].some(credentialText)) return setError(credentialWarning);
      if (data.notes.some((n) => sameNote(n.data, { title, body, project })))
        return setError(
          "This note is already saved in that project. Edit the existing copy or choose another title.",
        );
    }
    if (kind === "links" && !safeLink.safeParse(url).success)
      return setError("Enter an HTTPS link without a username or password.");
    const ok = await save(
      kind === "notes"
        ? {
            action: "notes",
            projectId: projectChoice.id,
            data: { ...base, body, project, pinned, decision: project && decision ? true : undefined },
          }
        : kind === "links"
          ? { action: "links", data: { ...base, url } }
          : { action: "counters", data: { ...base, unit, value, target } },
      revision,
    );
    if (ok) close();
  }
  return (
    <Modal
      title={
        draft.markdown !== undefined
          ? "Review Markdown"
          : (item ? "Edit " : "New ") + names[kind].toLowerCase()
      }
      close={close}
      busy={busy}
      wide={kind === "notes"}
    >
      <SaveForm busy={busy}
        className="st-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label>
          Title
          <input required data-focus value={title} onChange={(e) => name(e.target.value)} maxLength={100} />
        </label>
        {kind === "notes" ? (
          <>
            <label>
              Note text
              <textarea rows={10} value={body} onChange={(e) => write(e.target.value)} maxLength={30000} />
            </label>
            <ProjectField data={todos.data ?? { items: [], revision: 0 }} value={project} change={select} />
            {project && (
              <label className="st-check">
                <input type="checkbox" checked={decision} onChange={(e) => markDecision(e.target.checked)} />
                Record as a project decision
              </label>
            )}
            <label className="st-check">
              <input type="checkbox" checked={pinned} onChange={(e) => pin(e.target.checked)} />
              Pin to top
            </label>
          </>
        ) : kind === "links" ? (
          <label>
            Website
            <input
              required
              type="url"
              maxLength={1024}
              value={url}
              placeholder="https://"
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
        ) : (
          <>
            <div className="st-fields">
              <label>
                Current value
                <input
                  required
                  type="number"
                  step="any"
                  min={0}
                  value={value}
                  onChange={(e) => setValue(+e.target.value)}
                />
              </label>
              <label>
                Target
                <input
                  type="number"
                  min={1}
                  value={target ?? ""}
                  onChange={(e) => setTarget(e.target.value ? +e.target.value : null)}
                />
              </label>
            </div>
            <label>
              Unit
              <input maxLength={18} value={unit} onChange={(e) => setUnit(e.target.value)} />
            </label>
          </>
        )}
        {kind === "notes" && item && <NoteFiles title={title} body={body} project={project} />}
        {projectChoice.notice}
        <ColorPicker value={color} change={tint} />
        {conflict ?? (
          <FormActions
            busy={busy}
            disabled={projectChoice.blocked}
            error={error}
            save={"Save " + names[kind].toLowerCase()}
            remove={
              item
                ? async () => {
                    if (await save({ action: "remove", collection: kind, id }, revision)) close();
                  }
                : undefined
            }
          />
        )}
      </SaveForm>
    </Modal>
  );
}
export function CounterRow({ record: r, edit }: { record: Item<"counters">; edit: () => void }) {
  const { save, busy, error } = usePlanner();
  const change = (by: number) =>
    void save({ action: "counters", data: { ...r, value: Math.max(0, r.value + by) } });
  return (
    <div>
      <div className="st-row">
        <button className="st-link grow" style={{ color: palette[r.color] }} onClick={edit}>
          {r.title}
        </button>
        <div className="st-tools">
          <button
            className="st-icon"
            aria-label={"Decrease " + r.title}
            disabled={busy || r.value <= 0}
            onClick={() => change(-1)}
          >
            <Minus size={14} />
          </button>
          <strong>
            {fmt(r.value)}
            {r.target ? " / " + fmt(r.target) : ""} {r.unit}
          </strong>
          <button
            className="st-icon"
            aria-label={"Increase " + r.title}
            disabled={busy}
            onClick={() => change(1)}
          >
            <Plus size={14} />
          </button>
        </div>
      </div>
      <ErrorLine error={error} />
    </div>
  );
}
export function NotesPage({ detail }: RouteProps) {
  const { workspace } = useStudio();
  const { query, data } = usePlanner();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [term, search] = useState("");
  const [section, target] = detail.split(":");
  const kind: Kind = section === "links" || section === "counters" ? section : "notes";
  const current = data[kind].find((n) => n.data.id === (kind === "notes" ? detail : target));
  const rows = data[kind]
    .filter((r) =>
      [
        r.data.title,
        "decision" in r.data && r.data.decision ? "decision" : "",
        "body" in r.data ? r.data.body + " " + r.data.project : "url" in r.data ? r.data.url : r.data.unit,
      ]
        .join(" ")
        .toLowerCase()
        .includes(term.toLowerCase()),
    )
    .sort(
      (a, b) =>
        Number("pinned" in b.data && b.data.pinned) - Number("pinned" in a.data && a.data.pinned) ||
        b.modified.localeCompare(a.modified),
    );
  return (
    <>
      <Title
        help
        icon={FileText}
        title="Notes"
        tools={
          <div className="st-tools">
            {kind === "notes" && (
              <button className="st-btn" disabled={!query.data} onClick={() => go("notes", "markdown")}>
                Import Markdown
              </button>
            )}
            <button className="st-btn primary" disabled={!query.data} onClick={() => setDraft({ kind })}>
              <Plus size={16} />
              New {names[kind].toLowerCase()}
            </button>
          </div>
        }
      >
        Local notes, shortcuts and personal counters
      </Title>
      <div className="st-between">
        <Segments
          label="Library"
          value={kind}
          values={{ notes: "Notes", links: "Bookmarks", counters: "Counters" }}
          select={(k) => {
            search("");
            go("notes", k);
          }}
        />
        <div className="st-search" style={{ maxWidth: "320px" }}>
          <Search size={16} />
          <input
            aria-label="Search library"
            type="search"
            value={term}
            onChange={(e) => search(e.target.value)}
            placeholder="Search"
          />
        </div>
      </div>
      <Load query={query} />
      <div className={kind === "notes" ? "st-split asym" : "st-stack"}>
        <div className="st-tiles">
          {rows.map(({ data: r, modified }) => {
            const edit = () => setDraft({ kind, item: r });
            if ("body" in r)
              return (
                <button className="st-note home-panel st-stack" key={r.id} onClick={() => go("notes", r.id)}>
                  <span className="st-between">
                    <strong style={{ color: palette[r.color] }}>{r.title}</strong>
                    {r.pinned && <Pin size={16} aria-label="Pinned" />}
                  </span>
                  <span className="st-preserve">{r.body}</span>
                  <small>
                    {r.decision && "Decision · "}
                    {r.project && r.project + " · "}
                    {dateStamp(modified)}
                  </small>
                </button>
              );
            if ("url" in r)
              return (
                <Panel
                  key={r.id}
                  icon={Bookmark}
                  title={r.title}
                  tools={
                    <button className="st-icon" aria-label={"Edit " + r.title} onClick={edit}>
                      <Pencil size={15} />
                    </button>
                  }
                >
                  <OutLink url={r.url}>{new URL(r.url).host}</OutLink>
                </Panel>
              );
            return (
              <Panel key={r.id}>
                <CounterRow record={r} edit={edit} />
              </Panel>
            );
          })}
          {!rows.length && query.data && (
            <Panel>
              <Empty
                icon={kind === "links" ? Bookmark : kind === "counters" ? SlidersHorizontal : FileText}
                title={term ? "No matches" : "Your " + kind + " will appear here"}
              />
            </Panel>
          )}
        </div>
        {kind === "notes" && <QuickNote scope={storageKey(workspace.id)} />}
      </div>
      {draft ? (
        <RecordEdit
          draft={draft}
          close={() => {
            setDraft(null);
            if (detail === "markdown") go("notes");
          }}
        />
      ) : detail === "markdown" && query.data ? (
        <NotePicker
          close={() => go("notes")}
          open={({ title, body }) => setDraft({ kind: "notes", title, markdown: body })}
        />
      ) : (
        current && (
          <RecordEdit
            draft={{ kind, item: current.data }}
            close={() => go("notes", kind === "notes" ? "" : kind)}
          />
        )
      )}
    </>
  );
}
