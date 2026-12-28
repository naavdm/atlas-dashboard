import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ArrowDownToLine, ArrowLeft, ChevronRight, Copy, FileUp, ReceiptText } from "lucide-react";
import { costDocs, costFile, requestText } from "@shared/cost-files";
import {
  bounds,
  breakDown,
  compareCost,
  CostError,
  costSources,
  day,
  dimensions,
  facts,
  fileLimit,
  money,
  provider,
  type CostSource,
  type CostDimension,
  type CostReport,
  type SavedCost,
} from "@shared/cost-reports";
import { counted } from "@shared/wording";
import { download } from "./analytics";
import { emptyBook, readCosts, watchCosts, type CostBook, type CostChange } from "./cost-store";
import { useStudio } from "./state";
import { ErrorLine, Fold, Modal, OutLink } from "./ui";
import "./costs.css";

const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const stamp = (ms: number) =>
  new Date(ms)
    .toISOString()
    .replace("T", " ")
    .replace(/(?:\.000)?Z$/, "");
let shortDate: Intl.DateTimeFormat | undefined;
function range({ from, to }: { from: number; to: number }) {
  if (from % day || to % day) return stamp(from) + " → " + stamp(to);
  shortDate ??= new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return shortDate.formatRange(from, to - day);
}
function ExportHelp() {
  const [kind, pick] = useState<CostSource>("openai");
  const [first, from] = useState(() => date(Date.now() - 7 * day));
  const [last, through] = useState(() => date(Date.now() - day));
  const [group, split] = useState(false);
  const [copied, say] = useState("");
  const request = requestText(kind, first, last, group);
  return (
    <Fold title="How to get a report">
      <p>
        Ask your organization’s admin to export one response using their approved API tools. Choose completed
        UTC days and leave the page cursor empty.
      </p>
      <label>
        Report API
        <select value={kind} onChange={(e) => pick(e.target.value as CostSource)}>
          {Object.entries(costSources).map(([v, name]) => (
            <option key={v} value={v}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className="st-fields">
        <label>
          From (UTC)
          <input
            type="date"
            value={first}
            max={date(Date.now() - day)}
            onChange={(e) => from(e.target.value)}
          />
        </label>
        <label>
          Through (UTC)
          <input
            type="date"
            value={last}
            min={first}
            max={date(Date.now() - day)}
            onChange={(e) => through(e.target.value)}
          />
        </label>
      </div>
      <label className="st-check">
        <input type="checkbox" checked={group} onChange={(e) => split(e.target.checked)} />
        {kind === "analytics" ? "Group by model" : "Group by billing category"}
      </label>
      {request ? (
        <>
          <label>
            Request for your admin
            <textarea rows={4} value={request} readOnly onFocus={(e) => e.target.select()} />
          </label>
          <div className="st-tools">
            <button
              className="st-btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(request);
                  say(request);
                } catch {
                  say("manual");
                }
              }}
            >
              <Copy size={15} />
              Copy request
            </button>
            <OutLink url={costDocs[kind]}>Provider instructions</OutLink>
            <small role="status">
              {copied === request
                ? "Request copied"
                : copied === "manual"
                  ? "Select and copy the request above."
                  : ""}
            </small>
          </div>
          <small>
            {kind === "analytics"
              ? "Requires Anthropic Analytics or Console admin access."
              : "Requires organization admin access."}{" "}
            Keep credentials outside Atlas.
          </small>
          <p>Save only the response JSON. If there are more pages, shorten the dates or remove grouping.</p>
        </>
      ) : (
        <small className="st-warn">
          Choose 1–31 completed UTC days{kind === "analytics" ? " from 2026 onward" : ""}.
        </small>
      )}
    </Fold>
  );
}

function Summary({ report: r, portable }: { report: CostReport; portable: boolean }) {
  const [by, setBy] = useState<CostDimension>("period");
  const [selected, select] = useState("");
  const [limit, more] = useState(12);
  const info = useMemo(() => facts(r), [r]);
  const parts = useMemo(
    () =>
      Object.keys(dimensions).filter(
        (k) => k === "period" || r.periods.some((p) => p.lines.some((l) => l[k as keyof typeof l])),
      ) as CostDimension[],
    [r],
  );
  const period = by === "period" || !selected ? undefined : Number(selected);
  const rows = useMemo(() => breakDown(r, by, period), [r, by, period]);
  const total = rows.reduce((n, [, v]) => n + (v ?? 0n), 0n);
  const peak = rows.reduce((n, [, v]) => (v !== null && v > n ? v : n), 0n);
  const periods = new Map(r.periods.map((p) => [p.from, p]));
  const external = r.source === "openai" ? "Project" : "Workspace";
  const label = (d: CostDimension) => (d === "group" ? "Provider " + external.toLowerCase() : dimensions[d]);
  return (
    <>
      <div className="cost-hero">
        <small>
          {costSources[r.source]} · {portable ? "Atlas summary" : "File subtotal"}
        </small>
        <strong>{money(info.total, r.currency)}</strong>
        <span>
          {range(info)} UTC · {counted(info.lines, "cost line")}
        </span>
        <small>
          {r.refreshed ? "Provider refreshed " : "File first read "}
          {stamp(r.refreshed ?? r.readAt).slice(0, 16)} UTC
        </small>
      </div>
      {(info.partial || info.gap || info.empty > 0 || info.split) && (
        <div className="cost-caveats st-warn" role="note">
          {info.partial && (
            <p>
              Partial period. The last interval extends beyond the{" "}
              {r.refreshed ? "provider refresh" : "file read"}. Later exports may change.
            </p>
          )}
          {info.gap && <p>Some intervals are missing. Only periods in the file are included.</p>}
          {info.empty > 0 && (
            <p>{counted(info.empty, "period")} with no lines. Missing amounts stay unknown.</p>
          )}
          {info.split && <p>Includes partial UTC days. Each time range excludes its end.</p>}
        </div>
      )}
      <div className="st-fields">
        {parts.length > 1 ? (
          <label>
            Break down by
            <select
              value={by}
              onChange={(e) => {
                setBy(e.target.value as CostDimension);
                more(12);
                select("");
              }}
            >
              {parts.map((d) => (
                <option value={d} key={d}>
                  {label(d)}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <strong>Reported periods</strong>
        )}
        {by !== "period" && r.periods.length > 1 && (
          <label>
            Period (UTC)
            <select
              value={selected}
              onChange={(e) => {
                select(e.target.value);
                more(12);
              }}
            >
              <option value="">All reported periods</option>
              {r.periods.map((p) => (
                <option value={p.from} key={p.from}>
                  {range(p)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {by === "group" && (
        <small>These are provider {external.toLowerCase()} fingerprints. No Atlas project is assigned.</small>
      )}
      {period !== undefined && (
        <span role="status">Selected subtotal · {rows.length ? money(total, r.currency) : "No lines"}</span>
      )}
      <div className="cost-rows" role="region" aria-label="Cost breakdown" tabIndex={0}>
        {rows.slice(0, limit).map(([key, v]) => (
          <div key={key} className="cost-row">
            <span>
              {by === "period"
                ? range(periods.get(Number(key))!)
                : by === "group" && key !== "Unspecified"
                  ? external + " · " + key
                  : key}
            </span>
            <strong>{v === null ? "No lines" : money(v, r.currency)}</strong>
            {v !== null && v > 0n && peak > 0n && (
              <i aria-hidden style={{ width: Number((v * 10000n) / peak) / 100 + "%" }} />
            )}
          </div>
        ))}
        {rows.length > limit && (
          <button className="st-link" onClick={() => more(limit + 25)}>
            Show more · {rows.length - limit} remaining
          </button>
        )}
      </div>
      <Fold title="What this subtotal covers">
        <p>
          Only cost lines in this file. Atlas cannot verify the account, filters or earlier pages. Your
          provider may revise costs before invoicing.
        </p>
        <p>
          {r.source === "openai"
            ? "OpenAI amounts use the reported currency. The billed model can differ from the requested model."
            : r.source === "analytics"
              ? "Anthropic reports fractional cents. This view converts the discounted amount to USD before credits. List prices are excluded."
              : "Anthropic Console reports fractional cents, shown here in USD. Priority Tier costs can be absent."}
        </p>
        <p>
          Neither the AI Usage filters nor the display exchange rate applies. Atlas keeps this separate from
          session charges, budgets and project estimates.
        </p>
        <small>
          UTC interval from {stamp(info.from)} to {stamp(info.to)}, excluding the end.
        </small>
      </Fold>
    </>
  );
}

type View = { report: CostReport; portable: boolean; saved?: SavedCost };

// Each replacement is a new saved entry, even for an identical period.
function savedEntry(book: CostBook, saved: SavedCost) {
  return book.entries.find((r) => r.id === saved.id && r.savedAt === saved.savedAt);
}

export function CostReports({ close }: { close: () => void }) {
  const { workspace } = useStudio();
  const preview = !!workspace.preview;
  return (
    <ReportPanel
      key={workspace.id + ":" + preview}
      id={workspace.id}
      preview={preview}
      close={close}
    />
  );
}

function ReportPanel({ id, preview, close }: { id: string; preview: boolean; close: () => void }) {
  const [book, setBook] = useState(emptyBook);
  const [view, show] = useState<View>();
  const [acting, working] = useState(false);
  const [signal, check] = useReducer((n: number) => n + 1, 0);
  const [seen, mark] = useState(-1);
  const updates = useRef<ReturnType<typeof watchCosts> | null>(null);
  const busy = acting || (!preview && seen < 0);
  const [confirm, ask] = useState<CostChange>();
  const [error, fail] = useState("");
  const [notice, say] = useState("");
  const [storage, warn] = useState("");
  const [refreshNeeded, requireRefresh] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const prompt = useRef<HTMLDivElement>(null);
  const match = useMemo(
    () => (view && !view.saved ? compareCost(book.entries, view.report) : undefined),
    [book, view],
  );
  function reset() {
    ask(undefined);
    fail("");
    say("");
    requireRefresh(false);
  }
  // Discard a removed saved entry and any old confirmation. A selected file
  // belongs to this review, even when its contents match a removed report.
  const reconcile = useCallback((next: CostBook) => {
    setBook(next);
    show((current) => current?.saved && !savedEntry(next, current.saved) ? undefined : current);
    ask(undefined);
    requireRefresh(false);
    warn("");
  }, []);
  const inaccessible = useCallback((err: unknown) => {
    reconcile(emptyBook);
    say("");
    warn(err instanceof CostError ? err.message : "Storage is unavailable. You can still review a file.");
  }, [reconcile]);
  useEffect(() => {
    if (preview) return;
    const watch = watchCosts(id, check);
    updates.current = watch;
    return () => {
      watch.close();
      updates.current = null;
    };
  }, [id, preview]);
  // Coalesce signals during a user action. A newer signal supersedes a
  // pending read, so its result cannot put an older list back on screen.
  useEffect(() => {
    if (preview || acting || signal === seen) return;
    let active = true;
    readCosts(id).then(
      (data) => {
        if (!active) return;
        if (seen < 0 || data.revision !== book.revision || storage) {
          reconcile(data);
          if (seen >= 0) say("Saved reports updated. Review the current list before making changes.");
        }
        mark(signal);
      },
      (err) => {
        if (!active) return;
        inaccessible(err);
        mark(signal);
      },
    );
    return () => {
      active = false;
    };
  }, [id, preview, acting, signal, seen, book.revision, storage, reconcile, inaccessible]);
  useEffect(() => {
    if (!busy) (view ? back : choose).current?.focus();
  }, [view, busy]);
  useEffect(() => {
    if (confirm) prompt.current?.querySelector("button")?.focus();
  }, [confirm]);
  async function review(item: File) {
    reset();
    working(true);
    try {
      if (item.size > fileLimit) throw new CostError("Choose one cost report under 3 MB.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await item.arrayBuffer());
      show(await costFile(text));
    } catch (e) {
      fail(e instanceof CostError ? e.message : "Could not read the file. Choose a UTF-8 JSON response.");
    } finally {
      working(false);
    }
  }
  async function write(change?: CostChange) {
    if (preview || busy) return;
    reset();
    working(true);
    try {
      const data = await readCosts(id, change ? { revision: book.revision, change } : undefined);
      warn("");
      setBook(data);
      if (change) {
        updates.current?.notify();
        show(undefined);
        say(
          change.action === "save"
            ? "Saved on this device."
            : change.action === "clear"
              ? "Saved reports cleared."
              : "Summary removed.",
        );
      } else {
        if (view?.saved) show(undefined);
        say("Saved list reloaded.");
      }
    } catch (e) {
      reconcile(emptyBook);
      requireRefresh(true);
      fail(e instanceof CostError ? e.message : "Couldn’t update the saved list. Check storage and retry.");
    } finally {
      working(false);
    }
  }
  async function exportSummary() {
    if (!view || busy || confirm) return;
    fail("");
    say("");
    let report = view.report;
    if (view.saved) {
      working(true);
      try {
        const latest = await readCosts(id);
        const entry = savedEntry(latest, view.saved);
        if (latest.revision !== book.revision || !entry) {
          reconcile(latest);
          fail("Saved reports changed. No file was exported. Review the current list and try again.");
          return;
        }
        report = entry.report;
      } catch (err) {
        inaccessible(err);
        return;
      } finally {
        working(false);
      }
    }
    if (
      !download(
        "atlas-costs-" + provider(report.source).toLowerCase() + "-" + date(bounds(report).from) + ".json",
        JSON.stringify(report),
      )
    )
      fail("This summary could not be exported. Check the report for private information.");
  }
  const save: CostChange | undefined = view
    ? {
        action: "save",
        report: view.report,
        replace: match?.state === "replace" ? match.entry.id : undefined,
      }
    : undefined;
  const canKeep = !preview && !storage && !refreshNeeded;
  const confirmation = confirm && (
    <div className="cost-confirm" ref={prompt}>
      <strong>
        {confirm.action === "save"
          ? "Replace the saved period?"
          : confirm.action === "clear"
            ? "Clear all saved cost reports on this device?"
            : "Remove this saved summary?"}
      </strong>
      <small>
        {confirm.action === "save"
          ? "This replaces all of the earlier lines and groups. Make sure both exports cover the same organization and filters."
          : "The original file and any exports will remain."}
      </small>
      <div className="st-tools">
        <button className="st-btn" disabled={busy} onClick={() => ask(undefined)}>
          Cancel
        </button>
        <button className="st-btn primary" disabled={busy} onClick={() => void write(confirm)}>
          {confirm.action === "save"
            ? "Confirm replacement"
            : confirm.action === "clear"
              ? "Clear reports"
              : "Remove summary"}
        </button>
      </div>
    </div>
  );
  return (
    <Modal title="Organization costs" close={close} busy={acting} wide>
      <div className="st-stack cost-panel">
        {preview && (
          <small className="st-warn">Isolated preview · Use test files only. Saving is turned off.</small>
        )}
        {notice && (
          <p className="st-good" role="status">
            {notice}
          </p>
        )}
        <ErrorLine error={error || storage} />
        {(refreshNeeded || storage) && !preview && (
          <button className="st-link" disabled={busy} onClick={() => void write()}>
            Reload saved list
          </button>
        )}
        {view ? (
          <>
            <div className="st-between">
              <button
                ref={back}
                className="st-link"
                disabled={busy}
                onClick={() => {
                  reset();
                  show(undefined);
                }}
              >
                <ArrowLeft size={16} />
                All reports
              </button>
              <small>{view.saved ? "Saved on this device" : "Review · Unsaved"}</small>
            </div>
            <Summary report={view.report} portable={view.portable} />
            {match?.entry && (
              <div className="cost-caveats">
                <strong>
                  {match.state === "duplicate"
                    ? "Already saved"
                    : match.state === "older"
                      ? "Earlier snapshot"
                      : match.state === "overlap"
                        ? "Overlapping period"
                        : "Same period, different data"}
                </strong>
                <span>
                  {range(bounds(match.entry.report))} UTC ·{" "}
                  {money(facts(match.entry.report).total, match.entry.report.currency)} saved
                </span>
                {match.state === "overlap" && (
                  <small>Use non-overlapping dates for this provider or remove the saved period first.</small>
                )}
                {match.state === "older" && <small>Atlas keeps the more recent snapshot.</small>}
              </div>
            )}
            {canKeep && !view.saved && (
              <small>Saved lines stay in this browser profile, outside workspace backups.</small>
            )}
            <div className="st-tools cost-actions">
              {save && canKeep && match?.state === "new" && (
                <button className="st-btn primary" disabled={busy} onClick={() => void write(save)}>
                  Save on this device
                </button>
              )}
              {save && canKeep && match?.state === "replace" && (
                <button disabled={busy || !!confirm} className="st-btn" onClick={() => ask(save)}>
                  Replace saved period
                </button>
              )}
              {view.saved && canKeep && (
                <button
                  className="st-link"
                  disabled={busy || !!confirm}
                  onClick={() => ask({ action: "remove", id: view.saved!.id })}
                >
                  Remove report
                </button>
              )}
              <button className="st-btn" disabled={busy || !!confirm} onClick={() => void exportSummary()}>
                <ArrowDownToLine size={16} />
                Export summary
              </button>
            </div>
            {confirmation}
            <small>Exports contain financial data in plain JSON. Store them privately.</small>
          </>
        ) : (
          <>
            <div className="cost-start">
              <ReceiptText size={23} aria-hidden />
              <div>
                <strong>OpenAI &amp; Anthropic</strong>
                <p>
                  Review organization costs separately from your usage log. No admin keys or sign-in needed
                  here.
                </p>
              </div>
              <input
                ref={file}
                type="file"
                hidden
                accept=".json,application/json"
                aria-label="Organization cost JSON"
                onChange={(e) => {
                  const item = e.target.files?.[0];
                  e.target.value = "";
                  if (item) void review(item);
                }}
              />
              <button
                ref={choose}
                className="st-btn primary"
                disabled={busy}
                onClick={() => file.current?.click()}
              >
                <FileUp size={16} />
                Choose cost JSON
              </button>
            </div>
            <small>
              {busy
                ? "Reading local data…"
                : "One cost API response or Atlas summary, up to 3 MB. Your file stays on this device."}
            </small>
            <ExportHelp />
            {!!book.entries.length && (
              <>
                <div className="st-between">
                  <strong>Saved on this device</strong>
                  <button
                    className="st-link"
                    disabled={busy || !!confirm}
                    onClick={() => ask({ action: "clear" })}
                  >
                    Clear saved reports
                  </button>
                </div>
                {confirmation}
                <div>
                  {book.entries.map((entry) => (
                    <button
                      key={entry.id}
                      className="st-row cost-saved"
                      disabled={busy}
                      onClick={() => {
                        reset();
                        show({ report: entry.report, saved: entry, portable: false });
                      }}
                    >
                      <span>
                        <strong>{costSources[entry.report.source]}</strong>
                        <small>
                          {range(bounds(entry.report))} UTC · Saved {date(entry.savedAt)}
                        </small>
                      </span>
                      <strong>{money(facts(entry.report).total, entry.report.currency)}</strong>
                      <ChevronRight size={17} aria-hidden />
                    </button>
                  ))}
                </div>
                <small>
                  Reports stay in this browser profile for this workspace, outside dashboard backups. Export a
                  summary to move it to another device.
                </small>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
