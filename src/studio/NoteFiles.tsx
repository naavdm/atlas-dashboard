import { useMemo, useState } from "react";
import { Download, FileText, ListChecks } from "lucide-react";
import { decodeNote, noteChecks, noteFilename, noteFileBytes } from "@shared/note-file";
import { credentialText, credentialWarning } from "@shared/credential-text";
import { portableTask, todoLimit } from "@shared/todos";
import { counted } from "@shared/wording";
import { ErrorLine, Modal } from "./ui";
import { download } from "./analytics";
import { useTasks } from "./state";

export function NotePicker({
  open,
  close,
}: {
  open: (draft: { title: string; body: string }) => void;
  close: () => void;
}) {
  const [error, warn] = useState("");
  const [reading, lock] = useState(false);
  async function read(file: File) {
    warn("");
    lock(true);
    try {
      if (file.size > noteFileBytes) throw Error("Choose a Markdown file up to 125 KB.");
      open(decodeNote(file.name, await file.arrayBuffer()));
    } catch (e) {
      warn(
        e instanceof Error && e.name === "Error"
          ? e.message
          : "Unable to open this note. Check the file and try again.",
      );
    } finally {
      lock(false);
    }
  }
  return (
    <Modal title="Import Markdown" close={close} busy={reading}>
      <div className="st-stack">
        <FileText size={22} aria-hidden />
        <strong>Bring a note from Obsidian or another editor</strong>
        <p>
          Choose one .md or .markdown file. Atlas opens it as plain text for review. Attachments and links
          stay untouched.
        </p>
        <label>
          Markdown file
          <input
            data-focus
            type="file"
            accept=".md,.markdown,text/markdown"
            disabled={reading}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void read(file);
            }}
          />
        </label>
        <small>
          UTF-8, up to 30,000 characters. Only the copy you save goes into your workspace. Atlas never reads
          your vault or syncs changes.
        </small>
        {reading && <p role="status">Reading text…</p>}
        <ErrorLine error={error} />
      </div>
    </Modal>
  );
}

export function NoteFiles({ title, body, project }: { title: string; body: string; project: string }) {
  const [review, toggle] = useState(false);
  const checks = useMemo(() => noteChecks(body, project, []), [body, project]);
  return (
    <div className="st-tools">
      <button
        type="button"
        className="st-link"
        disabled={!title.trim()}
        onClick={() => download(noteFilename(title), body, "text/markdown;charset=utf-8", title)}
      >
        <Download size={15} aria-hidden />
        Export Markdown
      </button>
      {!!(checks.items.length || checks.invalid) && (
        <button type="button" className="st-btn" onClick={() => toggle(true)}>
          <ListChecks size={15} aria-hidden />
          Review checklist
        </button>
      )}
      {review && <CheckReview close={() => toggle(false)} body={body} project={project} />}
    </div>
  );
}

function CheckReview({ body, project, close }: { body: string; project: string; close: () => void }) {
  const { data, save, busy, error, setError } = useTasks();
  const [revision] = useState(data.revision);
  const [selected, choose] = useState<string[]>([]);
  const [added, done] = useState(0);
  const [shown, more] = useState(50);
  const { items, duplicates, invalid } = useMemo(
    () => noteChecks(body, project, data.items),
    [body, project, data.items],
  );
  const capacity = todoLimit - data.items.length;
  const blocked = data.revision !== revision;
  async function apply() {
    if (blocked || busy || selected.length > capacity || !selected.length) return;
    if (credentialText(project)) return setError(credentialWarning);
    const createdAt = new Date().toISOString();
    const tasks = items
      .filter((t) => selected.includes(t))
      .map((title) =>
        portableTask.safeParse({
          id: crypto.randomUUID(),
          title,
          project,
          createdAt,
          completedAt: null,
          dueDate: null,
          meta: {},
        }),
      );
    if (tasks.some((t) => !t.success)) return setError("Check the project name and the selected lines.");
    if (await save({ action: "transfer", items: tasks.map((t) => t.data!) }, revision)) done(tasks.length);
  }
  return (
    <Modal title="Checklist to tasks" close={close} busy={busy}>
      <div className="st-stack">
        {added ? (
          <>
            <strong role="status">
              {counted(added, "task")} added to {project || "Tasks"}
            </strong>
            <small>The note stays the same. Track completion in Tasks or on Home.</small>
            <button type="button" className="st-btn primary" onClick={close}>
              Back to note
            </button>
          </>
        ) : (
          <>
            <p>Copy unchecked lines to {project || "Tasks"}. This leaves the note unchanged.</p>
            {!!duplicates && (
              <small>
                {counted(duplicates, "match", "matches")} skipped by title and project, including completed
                tasks.
              </small>
            )}
            {!!invalid && (
              <small>
                {counted(invalid, "line")} skipped. Check for credentials or text over 160 characters.
              </small>
            )}
            {items.length > 0 && (
              <>
                <div className="st-between">
                  <strong>
                    {selected.length} of {items.length} selected
                  </strong>
                  <button
                    type="button"
                    className="st-link"
                    onClick={() => choose(selected.length ? [] : items.slice(0, shown))}
                  >
                    {selected.length
                      ? "Clear selection"
                      : items.length > shown
                        ? "Select visible"
                        : "Select all"}
                  </button>
                </div>
                <div
                  className="st-stack"
                  style={{ maxHeight: "38dvh", overflowY: "auto", padding: "6px", overflowWrap: "anywhere" }}
                >
                  {items.slice(0, shown).map((t) => (
                    <label key={t} className="st-check">
                      <input
                        type="checkbox"
                        checked={selected.includes(t)}
                        onChange={(e) =>
                          choose(e.target.checked ? [...selected, t] : selected.filter((s) => s !== t))
                        }
                      />
                      {t}
                    </label>
                  ))}
                  {items.length > shown && (
                    <button type="button" className="st-link" onClick={() => more(shown + 50)}>
                      Show more lines
                    </button>
                  )}
                </div>
              </>
            )}
            {blocked && <p role="alert">Your tasks changed. Close this review and open it again.</p>}
            {selected.length > capacity && (
              <p role="alert">Room for {counted(capacity, "more task")}. Choose fewer lines.</p>
            )}
            <ErrorLine error={error} />
            {!items.length ? (
              <button type="button" className="st-btn" onClick={close}>
                Back to note
              </button>
            ) : (
              <button
                className="st-btn primary"
                type="button"
                disabled={!selected.length || selected.length > capacity || busy || blocked}
                onClick={apply}
              >
                {busy
                  ? "Adding…"
                  : selected.length
                    ? "Add " + counted(selected.length, "task")
                    : "Choose tasks"}
              </button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
