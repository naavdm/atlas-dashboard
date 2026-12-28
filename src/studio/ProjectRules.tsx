import { useMemo, useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { ruleId, usageRule, type UsageRule } from "@shared/planner";
import { findRule, type Reading } from "@shared/analytics";
import { counted } from "@shared/wording";
import { usePlanner, useTasks } from "./state";
import { SaveForm, FormActions, Modal, ProjectField } from "./ui";
import { SessionLinks } from "./SessionLinks";
import type { Connections } from "@shared/connections";
import { SessionReview } from "./ProjectReview";

const names = { folder: "Folder or project", agent: "Agent", job: "Automation" };
type Field = keyof typeof names;
const keyOf = (r: Reading, key: Field) =>
  key === "folder" ? r.sourceProject : key === "job" ? r.sourceJob : r.agent;

export function ProjectRules({
  rows,
  close,
  connections,
}: {
  rows: Reading[];
  close: () => void;
  connections?: Connections;
}) {
  const { data, save, busy, error, setError } = usePlanner(),
    tasks = useTasks();
  const [revision, base] = useState(data.revision);
  const [draft, set] = useState<UsageRule>();
  const rules = data.rules.map((r) => r.data);
  const groups = useMemo(() => {
    const sources = new Map<string, string>(),
      jobs = new Map<string, string>(),
      counts = new Map<string, number>();
    for (const r of rows) {
      if (r.origin && (r.sourceProject || r.sourceJob || r.agent)) sources.set(r.origin, r.label);
      if (r.jobId === r.sourceJob && r.sourceJob && r.job) jobs.set(r.sourceJob, r.job);
      if (r.rule) counts.set(r.rule, 1 + (counts.get(r.rule) ?? 0));
    }
    return { sources, jobs, counts };
  }, [rows]);
  const name = (key: Field, match: string) =>
    key === "job" ? (groups.jobs.get(match) ?? "Automation · " + match.slice(-8)) : match;
  const display = new Map(groups.sources);
  if (draft && !display.has(draft.origin)) display.set(draft.origin, draft.label);
  // Disambiguated captions can exceed the 64-character connection-name limit.
  // Only persist the configured label. Rules match by the stable connection ID.
  const sourceLabel = (origin: string) =>
    connections?.sources.find((s) => s.config.id === origin)?.config.label ?? display.get(origin)!;
  const existing = draft && rules.some((r) => r.id === draft.id);
  const options = (origin: string, field: Field) => {
    const seen = new Set<string>();
    for (const row of rows)
      if (row.origin === origin) {
        const value = keyOf(row, field);
        if (value) seen.add(value);
      }
    if (draft?.origin === origin && draft.field === field && draft.match) seen.add(draft.match);
    return [...seen].sort((a, b) => name(field, a).localeCompare(name(field, b)));
  };
  function edit(rule?: UsageRule) {
    base(data.revision);
    setError("");
    if (rule) {
      set(rule);
      return;
    }
    const origin = groups.sources.keys().next().value;
    if (!origin) return;
    const field = (["folder", "agent", "job"] as const).find((k) => options(origin, k).length) ?? "folder";
    set({
      id: crypto.randomUUID(),
      origin,
      label: sourceLabel(origin),
      project: "",
      field,
      match: options(origin, field)[0] ?? "",
    });
  }
  if (!draft) {
    return (
      <Modal title="Project rules" close={close}>
        <div className="st-stack">
          <p>
            Match past and future usage to a project on one connection. Your original feed stays unchanged.
          </p>
          <details className="st-fold">
            <summary>How matching works</summary>
            <small>
              Session assignments take priority. Then Atlas checks the automation, folder and agent, in that
              order. Without a rule, Atlas checks linked directories and repositories. Ambiguous matches stay
              unassigned. Folder rules use the final directory name, including case.
            </small>
          </details>
          <SessionLinks rows={rows} connections={connections} />
          <SessionReview rows={rows} />
          {groups.sources.size ? (
            <button className="st-btn primary" onClick={() => edit()}>
              <Plus size={16} />
              New rule
            </button>
          ) : (
            <p>
              Connect an AI source with a project, agent or automation label to create a rule. Manual entries
              keep the project you entered.
            </p>
          )}
          <div>
            {rules.map((r) => (
              <button className="st-row" key={r.id} onClick={() => edit(r)}>
                <div className="grow">
                  <strong>
                    {name(r.field, r.match)} → {r.project}
                  </strong>
                  <small>
                    {display.get(r.origin) ?? r.label} · {names[r.field]} ·{" "}
                    {counted(groups.counts.get(r.id) ?? 0, "record")}
                  </small>
                </div>
                <Pencil size={15} />
              </button>
            ))}
          </div>
        </div>
      </Modal>
    );
  }
  const matches = options(draft.origin, draft.field);
  const index = new Map(rules.filter((r) => r.id !== draft.id).map((r) => [ruleId(r), r]));
  const duplicate = index.has(ruleId(draft));
  index.set(ruleId(draft), draft);
  let count = 0,
    tokens = 0,
    measured = 0,
    partial = false,
    overrides = 0;
  for (const r of rows)
    if (r.origin === draft.origin && keyOf(r, draft.field) === draft.match) {
      if (!r.assignmentConflict && findRule(index, r) === draft) {
        count++;
        if (r.tokenState !== "missing") {
          measured++;
          partial ||= r.tokenState === "partial";
          tokens += r.total;
        }
      } else overrides++;
    }
  return (
    <Modal title={existing ? "Edit project rule" : "New project rule"} close={close} busy={busy}>
      <SaveForm busy={busy}
        className="st-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (duplicate) return setError("A rule already exists for this match. Edit it in Project rules.");
          const parsed = usageRule.safeParse(draft);
          if (!parsed.success) return setError("Choose a match and provide a project.");
          if (await save({ action: "rules", data: parsed.data }, revision)) set(undefined);
        }}
      >
        <label>
          Usage source
          <select
            value={draft.origin}
            onChange={(e) => {
              const origin = e.target.value;
              set({
                ...draft,
                origin,
                label: sourceLabel(origin),
                match: options(origin, draft.field)[0] ?? "",
              });
            }}
          >
            {[...display].map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Match by
          <select
            value={draft.field}
            onChange={(e) => {
              const field = e.target.value as Field;
              set({ ...draft, field, match: options(draft.origin, field)[0] ?? "" });
            }}
          >
            {(Object.keys(names) as Field[]).map((k) => (
              <option key={k} value={k}>
                {names[k]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Exact value
          <select required value={draft.match} onChange={(e) => set({ ...draft, match: e.target.value })}>
            {!matches.length && <option value="">No values from this source</option>}
            {matches.map((m) => (
              <option key={m} value={m}>
                {name(draft.field, m)}
              </option>
            ))}
          </select>
        </label>
        <ProjectField
          free
          required
          data={tasks.data}
          value={draft.project}
          change={(project) => set({ ...draft, project })}
        />
        {duplicate ? (
          <p role="status">A rule exists for this value. Edit the existing rule instead.</p>
        ) : (
          <small role="status">
            {counted(count, "matching record")} ·{" "}
            {measured
              ? (partial || measured < count ? "≥ " : "") + counted(tokens, "token") + " across all dates."
              : "No token measurements."}{" "}
            {overrides > 0 &&
              counted(overrides, "higher priority match", "higher priority matches") + " excluded."}
          </small>
        )}
        {draft.field === "folder" && (
          <small>
            Project labels must match exactly, including case. Folder rules match only the final directory
            name, so folders with the same name on this source match together.
          </small>
        )}
        <FormActions
          busy={busy}
          error={error}
          save="Save rule"
          message="Remove this rule and recalculate attribution?"
          remove={
            existing
              ? async () => {
                  if (await save({ action: "remove", collection: "rules", id: draft.id }, revision))
                    set(undefined);
                }
              : undefined
          }
        />
      </SaveForm>
    </Modal>
  );
}
