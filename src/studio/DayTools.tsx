import { useState } from "react";
import { Check, Link2, RotateCw, X } from "lucide-react";
import { providers, type Connection, type Source } from "@shared/connections";
import { reviewedWork, type workChoices } from "@shared/day-sources";
import { dayPickLimit, externalTask, type DayPick, type DaySource } from "@shared/todos";
import { sourceHealth } from "@shared/status-checks";
import { counted } from "@shared/wording";
import { useConnectionAction, useRetryGate, type useSources } from "./connections";
import { ConnectionSetup } from "./IntegrationPage";
import { dayLabel, useStudio } from "./state";
import { ErrorLine, Load, Modal } from "./ui";

type Sources = ReturnType<typeof workChoices>;
type Configure = { source: Source; connectionId?: string };
type Props = {
  query: ReturnType<typeof useSources>;
  choices: Sources;
  picks: DayPick[];
  project: string;
  when: string;
  close: () => void;
  apply: (rows: DayPick[]) => void;
  setup?: boolean;
};

const tools = externalTask.shape.kind.options;
export function taskTool(source: Source) {
  return tools.some((id) => source === id);
}

function PickLabel({ row, source }: { row: DaySource; source?: Connection }) {
  const subtitle = [
    source?.config.label ?? providers[row.external.kind],
    row.project,
    row.dueDate &&
      "Due\u00a0" + dayLabel(row.dueDate).replaceAll(" ", "\u00a0") + (row.time ? " · " + row.time : ""),
    row.priority !== "normal" && row.priority,
    row.minutes && row.minutes + " min",
  ].filter(Boolean);
  return (
    <span className="dp-label">
      <span>{row.title}</span>
      <small>{subtitle.join(" · ")}</small>
    </span>
  );
}

export function ToolPicks({
  choices,
  picks,
  remove,
  busy,
  setup,
  when,
  project,
}: Pick<Props, "choices" | "picks" | "when" | "project" | "setup"> & {
  remove: (id: string) => void;
  busy: boolean;
}) {
  return (
    <section className="dp-picks" aria-label="Connected tasks in draft">
      <strong>From tools · {picks.length}</strong>
      <small>
        {setup ? "Apply changes to copy into " : "Save plan to copy into "}
        {project || "No project"} for {when.toLowerCase()}.
      </small>
      <div className="dp-scroll">
        {picks.map((pick) => (
          <div className="dp-item" key={pick.id}>
            <div className="grow">
              <PickLabel
                row={pick.expected}
                source={choices.options.get(pick.expected.external.key)?.source}
              />
              {!reviewedWork(choices.options, pick) && <small role="alert">Review in From tools</small>}
            </div>
            <button
              type="button"
              className="st-icon"
              disabled={busy}
              aria-label={"Remove from plan · " + pick.expected.title}
              onClick={() => remove(pick.id)}
            >
              <X size={15} />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

function SourceActions({ row, open }: { row: Connection; open: (c: Configure) => void }) {
  const { prefs, now } = useStudio();
  const waiting = useRetryGate(row);
  const { send, busy, error } = useConnectionAction();
  const { id, label, source, enabled } = row.config;
  const status = sourceHealth(row, now, prefs.refresh);
  return (
    <div>
      <div className="dp-between">
        <small>
          {providers[source] === label ? "" : providers[source] + " · "}
          {status.label}
        </small>
        <div className="st-tools">
          {enabled && row.auth !== "needed" && (
            <button
              className="st-link"
              type="button"
              disabled={busy || waiting}
              aria-label={"Refresh " + label}
              onClick={() =>
                void send({ action: "refresh", id, expectedRevision: row.configRevision, force: true })
              }
            >
              <RotateCw size={14} /> {busy ? "Checking…" : waiting ? "Retry later" : "Refresh"}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            className="st-link"
            onClick={() => open({ source, connectionId: id })}
          >
            Settings
          </button>
        </div>
      </div>
      <ErrorLine error={error} />
    </div>
  );
}

export function DayTools({ query, choices, picks, project, when, close, apply, setup }: Props) {
  const [picked, set] = useState(picks);
  const [term, find] = useState("");
  const [list, choose] = useState("");
  const [limit, more] = useState(12);
  const [config, open] = useState<Configure>();
  const [adding, add] = useState(false);
  const [tool, select] = useState<DaySource["external"]["kind"]>("todoist");
  const rows = query.data?.sources.filter((s) => taskTool(s.config.source)) ?? [];
  const selected = rows.find((s) => s.config.id === list) ?? (rows.length === 1 ? rows[0] : undefined);
  const showPicker = adding || !rows.length;
  const stale = picked.filter((p) => !reviewedWork(choices.options, p));
  const keys = new Map(picked.map((p) => [p.expected.external.key, p]));
  const needle = term.trim().toLowerCase();
  const filtered = [...choices.options.values()].filter(
    ({ source, expected }) =>
      (!selected || source.config.id === selected.config.id) &&
      (!needle ||
        [source.config.label, expected.title, expected.project, providers[expected.external.kind]].some(
          (text) => text.toLowerCase().includes(needle),
        )),
  );
  return (
    <Modal title="Tasks from tools" close={close}>
      <div className="dp-stack dp-plan">
        <div className="dp-body dp-stack">
          <div className="dp-head">
            <Link2 size={20} aria-hidden />
            <div className="grow">
              <strong>
                {project || "No project"} · {when}
              </strong>
              <small>
                {setup ? "Apply changes" : "Save your plan"} to copy tasks with their dates and priorities.
                Completion stays in Atlas.
              </small>
            </div>
          </div>
          <Load query={query} />
          {query.data && (
            <>
              {!!rows.length && (
                <div className="dp-stack dp-sources">
                  <div className="dp-between">
                    {rows.length === 1 ? (
                      <strong>{rows[0].config.label}</strong>
                    ) : (
                      <select
                        aria-label="Task source"
                        value={selected?.config.id ?? ""}
                        onChange={(e) => {
                          choose(e.target.value);
                          more(12);
                        }}
                      >
                        {rows.length > 1 && <option value="">All tools</option>}
                        {rows.map((row) => (
                          <option value={row.config.id} key={row.config.id}>
                            {row.config.label}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      className="st-link"
                      type="button"
                      aria-expanded={adding}
                      onClick={() => add(!adding)}
                    >
                      {adding ? "Hide setup" : "Add a tool"}
                    </button>
                  </div>
                  {selected && <SourceActions key={selected.config.id} row={selected} open={open} />}
                </div>
              )}
              {showPicker && (
                <div className="dp-stack dp-sources">
                  <strong>{rows.length ? "Another source" : "Where do you keep your tasks?"}</strong>
                  <div className="dp-between">
                    <select
                      aria-label="Tool to connect"
                      value={tool}
                      onChange={(e) => select(e.target.value as typeof tool)}
                    >
                      {tools.map((id) => (
                        <option key={id} value={id}>
                          {providers[id]}
                        </option>
                      ))}
                    </select>
                    <button className="st-btn" type="button" onClick={() => open({ source: tool })}>
                      <Link2 size={15} />
                      Connect
                    </button>
                  </div>
                  <small>Connections save separately. Your draft stays open.</small>
                </div>
              )}
              {!!stale.length && (
                <div className="dp-stack dp-sources" role="alert">
                  <strong>Review changed tasks</strong>
                  {stale.map((row) => (
                    <small key={row.id}>{row.expected.title}</small>
                  ))}
                  <button
                    className="st-link"
                    type="button"
                    onClick={() => set(picked.filter((p) => !stale.includes(p)))}
                  >
                    Remove outdated picks
                  </button>
                </div>
              )}
              {!!rows.length && (
                <>
                  {(choices.options.size > 5 || term) && (
                    <input
                      type="search"
                      aria-label="Find connected tasks"
                      placeholder="Find by title, project or tool"
                      value={term}
                      onChange={(e) => {
                        find(e.target.value);
                        more(12);
                      }}
                    />
                  )}
                  {filtered.length > 0 ? (
                    <div className="dp-scroll dp-work">
                      {filtered.slice(0, limit).map(({ source, expected }) => {
                        const key = expected.external.key;
                        const entry = keys.get(key);
                        return (
                          <label key={key} className="dp-item">
                            <input
                              type="checkbox"
                              checked={!!entry && !stale.includes(entry)}
                              disabled={entry ? stale.includes(entry) : picked.length >= dayPickLimit}
                              onChange={(e) =>
                                set(
                                  e.target.checked
                                    ? [...picked, { id: crypto.randomUUID(), expected }]
                                    : picked.filter((p) => p !== entry),
                                )
                              }
                            />
                            <PickLabel row={expected} source={source} />
                          </label>
                        );
                      })}
                      {filtered.length > limit && (
                        <button className="st-link" type="button" onClick={() => more(limit + 20)}>
                          Show more · {limit} of {filtered.length}
                        </button>
                      )}
                    </div>
                  ) : (
                    <small>{term ? "No matching tasks." : "No new tasks in this list."}</small>
                  )}
                  {picked.length >= dayPickLimit && (
                    <small role="status">
                      Up to {dayPickLimit} tasks per plan. Uncheck one to choose another.
                    </small>
                  )}
                  {(!!choices.copied || !!choices.unavailable) && (
                    <small>
                      {[
                        choices.copied ? counted(choices.copied, "item") + " already in Tasks" : "",
                        choices.unavailable
                          ? counted(choices.unavailable, "item") + " to review in Tasks → Connected"
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}{" "}
                      across all tools.
                    </small>
                  )}
                </>
              )}
            </>
          )}
        </div>
        <div className="st-actions">
          <button type="button" className="st-link" onClick={close}>
            Back
          </button>
          {(!!picks.length || !!rows.length) && (
            <button
              type="button"
              className="st-btn primary"
              disabled={!!stale.length || (!picked.length && !picks.length) || !query.data || query.isError}
              onClick={() => apply(picked)}
            >
              <Check size={16} /> {picked.length ? "Use " + counted(picked.length, "task") : "Clear picks"}
            </button>
          )}
        </div>
      </div>
      {config && (
        <ConnectionSetup
          {...config}
          onVerified={(id) => {
            choose(id);
            add(false);
            find("");
            more(12);
          }}
          close={() => open(undefined)}
        />
      )}
    </Modal>
  );
}
