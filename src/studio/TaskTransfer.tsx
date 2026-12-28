import { useState } from "react";
import { PasteButton, PasteTasks } from "./PasteTasks";
import { Download, Upload } from "lucide-react";
import { fileLimit, header, parseTaskFile, taskFile } from "@shared/task-file";
import type { Todo } from "@shared/todos";
import { counted } from "@shared/wording";
import { useStudio, useTasks, go } from "./state";
import { download } from "./analytics";
import { ErrorLine, Fold, Modal } from "./ui";

type Preview = ReturnType<typeof parseTaskFile> & { revision: number };
export function TaskTransfer({
  close,
  selection,
  planning = false,
}: {
  close: () => void;
  selection?: Todo[];
  planning?: boolean;
}) {
  const { today } = useStudio();
  const { data, save, busy, error, setError } = useTasks();
  const [reading, lock] = useState(false);
  const [pasting, paste] = useState(false);
  const [review, preview] = useState<Preview>();
  const [subset, pick] = useState(false);
  const [descriptions, includeDescriptions] = useState(true);
  const [notice, set] = useState("");
  const rows = subset ? (selection ?? []) : data.items;
  const stale = !!review && review.revision !== data.revision;
  function exportRows(format: "csv" | "json") {
    setError("");
    const text = taskFile(rows, format, { descriptions });
    if (new TextEncoder().encode(text).length > fileLimit)
      return setError("Choose fewer tasks to fit one import file, or use Backup and recovery.");
    download(
      "atlas-tasks-" + today + "." + format,
      text,
      format === "csv" ? "text/csv;charset=utf-8" : "application/json",
    );
  }
  async function load(file?: File) {
    preview(undefined);
    setError("");
    set("");
    if (!file) return;
    lock(true);
    try {
      if (file.size > fileLimit) throw Error("Choose a task file under 22 MB.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      preview({ ...parseTaskFile(text, data.items), revision: data.revision });
    } catch (e) {
      setError(
        e instanceof Error && e.name === "Error" ? e.message : "Choose a UTF-8 CSV or Atlas task JSON file.",
      );
    } finally {
      lock(false);
    }
  }
  async function add() {
    if (!review?.items.length || stale) return;
    if (await save({ action: "transfer", items: review.items }, review.revision)) {
      set(counted(review.items.length, "task") + " imported. Existing records were left in place.");
      preview(undefined);
    }
  }
  return (
    <Modal title="Task files" close={close} busy={busy || reading}>
      <div className="st-stack">
        {!planning && (
          <>
            <strong>Export {counted(rows.length, "task")}</strong>
            {selection?.length !== undefined && selection.length !== data.items.length && (
              <label className="st-check">
                <input type="checkbox" checked={subset} onChange={(e) => pick(e.target.checked)} />
                Only this view · {selection.length}
              </label>
            )}
            {rows.some((row) => !!row.meta?.description) && (
              <label className="st-check">
                <input
                  type="checkbox"
                  checked={descriptions}
                  onChange={(e) => includeDescriptions(e.target.checked)}
                />
                Include task descriptions
              </label>
            )}
            <div className="st-tools">
              {rows.some(t => t.booking?.more.length) && <small className="st-warn">Task files include the first time block only. Use Backup and recovery to keep every session.</small>}
              <button className="st-btn" disabled={!rows.length} onClick={() => exportRows("csv")}>
                <Download size={15} />
                Export CSV
              </button>
              <button className="st-btn" disabled={!rows.length} onClick={() => exportRows("json")}>
                <Download size={15} />
                Export JSON
              </button>
            </div>
            <small>
              Files are unencrypted. Titles, checklists and schedules are included.{" "}
              {descriptions
                ? "Descriptions may contain private links from copied tasks."
                : "Descriptions are omitted."}{" "}
              Connections, dependencies and linked goals stay behind.
            </small>
            <button
              className="st-link"
              onClick={() => {
                close();
                go("settings", "backups");
              }}
            >
              Back up the full workspace instead
            </button>
          </>
        )}
        {planning ? (
          <p>
            Files add tasks to your workspace immediately. Return to your plan to choose which ones to
            schedule.
          </p>
        ) : (
          <div className="st-between">
            <strong>Import tasks</strong>
            <PasteButton disabled={busy || reading} open={() => paste(true)} />
          </div>
        )}
        {pasting && <PasteTasks close={() => paste(false)} />}
        <label>
          CSV or Atlas JSON
          <input
            disabled={busy || reading}
            type="file"
            accept=".csv,text/csv,.json,application/json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              void load(file);
            }}
          />
        </label>
        <Fold title="CSV headings and formats">
          <p>
            Use UTF-8 and a title column. Other template headings are optional. Dates use YYYY-MM-DD. A time
            needs a due date. Use HH:MM and separate labels with semicolons.
          </p>
          <p>
            Priority · low, normal, high or urgent. Stage · queue, doing or waiting. For repeating schedules
            and checklists, use a previous export as a guide.
          </p>
          <button
            className="st-link"
            onClick={() => download("atlas-columns.csv", header + "\r\n", "text/csv")}
          >
            Download CSV headings
          </button>
        </Fold>
        <ErrorLine error={error} />
        {notice && <p role="status">{notice}</p>}
        {reading && <p role="status">Checking tasks…</p>}
        {review && (
          <>
            <p role="status">
              {counted(review.items.length, "new task")} · {counted(review.skipped, "duplicate")} skipped
            </p>
            {review.skipped > 0 && (
              <small>
                Matches use the task ID. Rows without IDs use title, project, due date and time, plan,
                scheduled block, repeat rule and completion.
              </small>
            )}
            <div>
              {review.items.slice(0, 6).map((t) => (
                <div key={t.id} className="st-row">
                  <span className="grow">{t.title}</span>
                  <small>
                    {[
                      t.project,
                      t.dueDate,
                      t.meta.time,
                      t.meta.planned,
                      t.meta.block && t.meta.block.day + " " + t.meta.block.from + "–" + t.meta.block.until,
                      t.completedAt ? "Completed" : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </div>
              ))}
              {review.items.length > 6 && <small>Plus {counted(review.items.length - 6, "more task")}</small>}
            </div>
            {stale && (
              <p role="alert">
                Your task list changed. Select the file again to compare with the current list.
              </p>
            )}
            {!!review.items.length && (
              <button className="st-btn primary" disabled={busy || stale} onClick={add}>
                <Upload size={15} />
                {busy ? "Saving…" : "Import " + counted(review.items.length, "task")}
              </button>
            )}
          </>
        )}
        {planning && (
          <button className="st-btn" disabled={busy || reading} onClick={close}>
            Back to plan
          </button>
        )}
      </div>
    </Modal>
  );
}
