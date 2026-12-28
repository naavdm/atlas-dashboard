import { findAssignment } from "@shared/session-link";
import type { Connections } from "@shared/connections";
import { CounterDates } from "./CounterDates";
import { useDraftProject, usePlannerDraft } from "./DraftGuard";
import { calendarClock } from "../lib/zoned";
import { counted } from "@shared/wording";
import { useMemo, useRef, useState } from "react";
import { credentialText, credentialWarning } from "@shared/credential-text";
import { usageFileBytes, usageFileEntries, usageBatches, batchContents } from "@shared/usage-transfer";
import { z } from "zod";
import { priceSource } from "@shared/usage-prices";
import { usageEntry, type Item } from "@shared/planner";
import { costLabels, fields, metricValue, type Reading } from "@shared/analytics";
import { usePlanner, useTasks, dateStamp, fmt } from "./state";
import { download, localInput, useMoney } from "./analytics";
import { automationChoices } from "@shared/usage-groups";
import { useSources } from "./connections";
import { SaveForm, FormActions, Modal, ProjectField } from "./ui";
import { openGuide } from "./Guide";

type Entry = Item<"usage">;
const textFields = { provider: "Provider", model: "Model", agent: "Agent", session: "Session identifier" };
const tokenFields = {
  input: "Input",
  output: "Output",
  cacheRead: "Cache read",
  cacheWrite: "Cache write",
  reasoning: "Reasoning within output",
};
function AutomationField({
  id,
  select,
  original,
}: {
  id?: string;
  select: (id: string) => void;
  original?: string;
}) {
  const plan = usePlanner().data;
  const sources = useSources().data;
  const jobs = useMemo(() => automationChoices(plan, sources), [plan, sources]);
  return (
    <label>
      Automation
      <select value={id ?? ""} onChange={(e) => select(e.target.value)}>
        <option value="">{original ? "Use source · " + original : "Unassigned"}</option>
        {id && !jobs.some(([key]) => key === id) && <option value={id}>Unavailable automation</option>}
        {jobs.map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
export function UsageEdit({ close, row }: { row?: Entry; close: () => void }) {
  const { data, save, busy, error, setError } = usePlanner(),
    tasks = useTasks();
  const { revision, conflict } = usePlannerDraft(data, "usage", row, close, () => setError(""));
  const selectedProject = useDraftProject(row?.project ?? "", tasks.query.data);
  const [v, set] = useState<Entry>(
    () =>
      row ?? {
        id: crypto.randomUUID(),
        at: new Date().toISOString(),
        provider: "",
        model: "",
        agent: "",
        project: "",
        session: "",
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        reasoning: 0,
        cost: null,
        kind: "billed",
      },
  );
  const [at, stamp] = useState(localInput(v.at));
  const patch = (p: Partial<Entry>) => set({ ...v, ...p });
  async function submit() {
    if (conflict || busy || selectedProject.blocked) return;
    const when = calendarClock.instant(at, v.at);
    if (!Number.isFinite(when))
      return setError("That local time does not exist in " + calendarClock.zone + ".");
    if (when > Date.now()) return setError("Enter a past or current time.");
    const r = usageEntry.safeParse({ ...v, project: selectedProject.name, at: new Date(when).toISOString() });
    if ((v.cacheWrite1h ?? 0) > v.cacheWrite)
      return setError("One-hour writes cannot exceed total cache writes.");
    if (!r.success)
      return setError("Include a provider and tokens or a cost. Reasoning cannot exceed output.");
    if (await save({ action: "usage", data: r.data, projectId: selectedProject.id }, revision)) close();
  }
  return (
    <Modal title={row ? "Edit usage" : "Log usage"} close={close} busy={busy} wide>
      <SaveForm busy={busy}
        className="st-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="st-fields">
          {(Object.keys(textFields) as (keyof typeof textFields)[]).map((k) => (
            <label key={k}>
              {textFields[k]}
              <input
                required={k === "provider"}
                maxLength={k === "session" ? 128 : 96}
                value={v[k]}
                list={k === "agent" ? "st-ai-agents" : undefined}
                onChange={(e) => patch({ [k]: e.target.value })}
              />
            </label>
          ))}
          <datalist id="st-ai-agents">
            {data.agents.map(({ data: a }) => (
              <option key={a.id} value={a.title} />
            ))}
          </datalist>
          <ProjectField free data={tasks.data} value={selectedProject.name} change={selectedProject.select} />
          <AutomationField id={v.jobId} select={(jobId) => patch({ jobId })} />
          <label>
            Elapsed seconds
            <input
              type="number"
              step={1}
              min={0}
              max={31536000}
              placeholder="Unknown"
              value={v.elapsed ?? ""}
              onChange={(e) => patch({ elapsed: e.target.value === "" ? undefined : +e.target.value })}
            />
          </label>
          <label>
            Recorded at
            <input type="datetime-local" value={at} required onChange={(e) => stamp(e.target.value)} />
          </label>
        </div>
        <p>Enter tokens once. Exclude cache from input. Include reasoning in output.</p>
        <div className="st-fields">
          {(Object.keys(tokenFields) as (keyof typeof tokenFields)[]).map((k) => (
            <label key={k}>
              {tokenFields[k]}
              <input
                type="number"
                step={1}
                min={0}
                max={1e14}
                value={v[k] || ""}
                placeholder="0"
                onChange={(e) =>
                  patch({
                    [k]: Number(e.target.value),
                    ...(k === "cacheWrite" && !+e.target.value && { cacheWrite1h: undefined }),
                  })
                }
              />
            </label>
          ))}
          {!!v.cacheWrite && (
            <label>
              One-hour writes within cache writes
              <input
                type="number"
                step={1}
                min={0}
                max={v.cacheWrite}
                placeholder="Unknown"
                value={v.cacheWrite1h ?? ""}
                onChange={(event) =>
                  patch({ cacheWrite1h: event.target.value === "" ? undefined : +event.target.value })
                }
              />
            </label>
          )}
          {(["calls", "tools"] as const).map((k) => (
            <label key={k}>
              {fields[k]}
              <input
                type="number"
                step={1}
                min={0}
                max={1e14}
                placeholder="Unknown"
                value={v[k] ?? ""}
                onChange={(event) =>
                  patch({ [k]: event.target.value === "" ? undefined : Number(event.target.value) })
                }
              />
            </label>
          ))}
          <label>
            Cost in USD
            <input
              type="number"
              min={0}
              step="any"
              value={v.cost ?? ""}
              placeholder="Unknown"
              onChange={(e) => patch({ cost: e.target.value === "" ? null : +e.target.value })}
            />
          </label>
          <label>
            Cost basis
            <select value={v.kind} onChange={(e) => patch({ kind: e.target.value as Entry["kind"] })}>
              {(["billed", "estimate", "subscription"] as const).map((k) => (
                <option key={k} value={k}>
                  {costLabels[k]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <small>Skip usage already counted by a connected source.</small>
        {selectedProject.notice}
        {conflict ?? (
          <FormActions
            disabled={selectedProject.blocked}
            busy={busy}
            error={error}
            remove={
              row
                ? async () => {
                    if (await save({ action: "remove", collection: "usage", id: v.id }, revision)) close();
                  }
                : undefined
            }
            save={row ? "Save changes" : "Save entry"}
          />
        )}
      </SaveForm>
    </Modal>
  );
}
export function UsageImport({ close }: { close: () => void }) {
  const { data, save, busy, error, setError } = usePlanner();
  const [rows, choose] = useState<Entry[]>([]);
  const [selected, select] = useState(0);
  const batches = useMemo(() => usageBatches(data.usage), [data.usage]);
  const part = Math.min(selected, Math.max(0, batches.length - 1));
  const read = useRef(0);
  const [id] = useState(() => crypto.randomUUID());
  async function parse(file?: File) {
    const serial = ++read.current;
    choose([]);
    setError("");
    if (!file) return;
    try {
      if (file.size > usageFileBytes) throw Error();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (serial !== read.current) return;
      if (credentialText(text)) return setError(credentialWarning);
      const items = z.array(usageEntry).min(1).max(usageFileEntries).parse(JSON.parse(text));
      const ids = new Set(data.usage.map((r) => r.data.id));
      if (items.some((r) => ids.has(r.id)) || new Set(items.map((r) => r.id)).size !== items.length)
        return setError("This file contains duplicate entries or previously imported IDs.");
      if (items.some((r) => Date.parse(r.at) > Date.now()))
        return setError("Check the entry times. Future usage cannot be logged.");
      choose(items);
    } catch {
      if (serial === read.current) setError("Use a JSON array with 1–500 valid usage entries under 1 MB.");
    }
  }
  return (
    <Modal title="Import usage" close={close} busy={busy}>
      <SaveForm busy={busy}
        className="st-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!rows.length) return setError("Choose a usage file first.");
          if (await save({ action: "usageImport", id, entries: rows })) close();
        }}
      >
        <p>
          Use a JSON array of Atlas manual entries. Each record needs a unique UUID and a UTC time.
          Imported rows add to your totals.
        </p>
        <small>
          For saved API responses, connect a usage file in Integrations. For billing exports, use Cost reports.{" "}
          <button type="button" className="st-link" onClick={() => openGuide("usage")}>
            Open usage file guide
          </button>
        </small>
        <label>
          JSON file
          <input
            type="file"
            accept=".json,application/json"
            onChange={(e) => void parse(e.target.files?.[0])}
          />
        </label>
        {rows.length > 0 && (
          <strong>
            {counted(rows.length, "entry", "entries")} ·{" "}
            {rows.some((r) => r.input || r.output || r.cacheRead || r.cacheWrite)
              ? fmt(rows.reduce((n, r) => n + r.input + r.output + r.cacheRead + r.cacheWrite, 0)) + " tokens"
              : "No token counts"}
          </strong>
        )}
        {batches.length > 0 && (
          <div className="st-stack">
            {batches.length > 1 && (
              <>
                <small>
                  Export each part for a complete manual ledger, or use an encrypted workspace backup in
                  Settings.
                </small>
                <label>
                  File to export
                  <select value={part} onChange={(e) => select(+e.target.value)}>
                    {batches.map(({ start, end }, i) => (
                      <option value={i} key={start}>
                        Part {i + 1} of {batches.length} · entries {start + 1}–{end}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <button
              type="button"
              className="st-link"
              onClick={() =>
                download(
                  "atlas-manual-usage" +
                    (batches.length === 1 ? "" : "-" + (part + 1) + "-of-" + batches.length) +
                    ".json",
                  batchContents(data.usage, batches[part]),
                )
              }
            >
              {batches.length === 1 ? "Export manual entries" : "Export part " + (part + 1)}
            </button>
          </div>
        )}
        <FormActions busy={busy} error={error} save="Import entries" />
      </SaveForm>
    </Modal>
  );
}
export function UsageDetail({ row: r, close, counters }: { row: Reading; close: () => void; counters?: Connections }) {
  const money = useMoney();
  const { data, save, busy, error, setError } = usePlanner(),
    tasks = useTasks();
  const rate = data.rates.find((item) => item.data.id === r.equivalentRateId)?.data;
  const [revision] = useState(data.revision);
  const [assignment] = useState(() => findAssignment(data.assignments, r));
  const [assignmentId] = useState(() => assignment?.id ?? crypto.randomUUID());
  // A displayed project may be an unconfirmed source label or a rule result.
  // Never turn it into a session override when the user changes only the automation.
  const [project, set] = useState(assignment?.project ?? "");
  const [jobId, setJob] = useState(assignment?.jobId);
  async function submit() {
    if (!r.session || (!project.trim() && !jobId))
      return setError("Choose a project or an automation for this session.");
    if (
      await save(
        {
          action: "assignments",
          data: {
            id: assignmentId,
            source: r.source,
            origin: r.origin,
            session: r.session,
            project,
            jobId,
          },
        },
        revision,
      )
    )
      close();
  }
  return (
    <Modal title={r.label + " · " + dateStamp(r.at)} close={close} busy={busy}>
      <SaveForm busy={busy}
        className="st-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p>{[r.provider, r.model, r.agent].filter(Boolean).join(" · ")}</p>
        {["openai", "codex", "openrouterFile", "gemini"].includes(r.source) && (
          <small>
            Uses the provider total. Cached inputs are part of the prompt. Individual fields can overlap.
          </small>
        )}
        {["anthropic", "claude"].includes(r.source) && (
          <small>Input, output, cache reads and cache writes contribute separately.</small>
        )}
        <div>
          <div className="st-row">
            <strong>Tokens</strong>
            <strong>
              {r.tokenState === "missing"
                ? "—"
                : (r.tokenState === "partial" ? "At least " : "") + fmt(r.total)}
            </strong>
          </div>
          {(Object.keys(fields) as (keyof typeof fields)[]).map((k) => (
            <div className="st-row" key={k}>
              <span>{fields[k]}</span>
              <span>{metricValue(r, k) === null ? "—" : fmt(r[k]!)}</span>
            </div>
          ))}
          {r.cacheWrite1h !== undefined && (
            <div className="st-row">
              <span>One-hour writes within cache writes</span>
              <span>{fmt(r.cacheWrite1h)}</span>
            </div>
          )}
          {r.elapsed !== undefined && (
            <div className="st-row">
              <span>{r.source === "openclaw" ? "Automation run duration" : "Session span · includes idle time"}</span>
              <strong>{fmt(r.elapsed / 60)} min</strong>
            </div>
          )}
          {r.job && (
            <div className="st-row">
              <span>Automation</span>
              <strong>{r.job}</strong>
            </div>
          )}
          <div className="st-row">
            <span>Cost · {costLabels[r.kind]}</span>
            <span>{r.cost === null ? "—" : money(r.cost)}</span>
          </div>
        </div>
        {r.equivalent !== undefined && (
          <div className="st-between">
            <small>{rate && priceSource(rate) + " · From " + rate.from}</small>
            <strong>{money(r.equivalent)} API equivalent</strong>
          </div>
        )}
        {counters && tasks.query.data && !tasks.query.isError && !busy && data.revision === revision &&
          project === (assignment?.project ?? "") && jobId === assignment?.jobId && (
            <CounterDates row={r} sources={counters} plannerRevision={revision} todoRevision={tasks.data.revision} />
          )}
        {r.valuedVia && <small>API equivalent calculated from the matching {r.valuedVia} record.</small>}
        {r.chargeFrom && <small>Reported charge supplied by {r.chargeFrom}.</small>}
        {r.copies && r.copies > 1 && <small>{r.copies} matching source records counted once.</small>}
        {r.conflict && (
          <small className="st-warn">
            Source copies disagree. Check the original records before assigning this session.
          </small>
        )}
        {r.attribution && <small>{r.attribution}</small>}
        {!!r.projectCandidates?.length && <small>Possible projects · {r.projectCandidates.join(", ")}</small>}
        {r.rule && (
          <small>
            Assigned to {r.project} by a project rule. Source project · {r.sourceProject || "Unassigned"}. An
            explicit session project takes priority.
          </small>
        )}
        {r.rateId && <small>Estimated with your saved model price. Edit it under Model prices.</small>}
        {!r.session && ["openai", "anthropic", "gemini", "openrouterFile"].includes(r.source) && (
          <small>
            This response has no session.{" "}
            {r.sourceProject || r.agent
              ? "Match a source project or agent under AI Usage → Tools → Project rules."
              : "Include a project or agent in the response wrapper to use Project rules."}{" "}
            To assign a session, add a session ID to the wrapper.{" "}
            <button type="button" className="st-link" onClick={() => openGuide("usage")}>
              Open usage file guide
            </button>
          </small>
        )}
        {r.session && (
          <>
            <small>
              Session {r.session} · Applies to every record in this session on this source.
            </small>
            <small>
              {!r.rule && r.project && !r.projectCandidates && <>Current project · {r.project}. </>}
              Leave Project empty to use automatic matching when assigning an automation.
            </small>
            <ProjectField free data={tasks.data} value={project} change={set} />
            <AutomationField id={jobId} select={setJob} original={!assignment?.jobId ? r.job : undefined} />
            <FormActions
              busy={busy}
              error={error}
              save="Assign session"
              message="Remove the local assignment?"
              remove={
                assignment
                  ? async () => {
                      if (
                        await save(
                          { action: "remove", collection: "assignments", id: assignment.id },
                          revision,
                        )
                      )
                        close();
                    }
                  : undefined
              }
            />
          </>
        )}
      </SaveForm>
    </Modal>
  );
}
