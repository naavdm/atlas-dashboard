import { useId, useRef, type ReactNode } from "react";
import { Fold } from "../ui";
import { connectors, providers, type Connections, type Source } from "@shared/connections";
import type { SetupPlan } from "@shared/setup-plan";
import { ConnectOptions, type OpenSource } from "./Questions";
import type { ToolChoice } from "./suggestions";

export type ToolReview = {
  proposal: SetupPlan;
  draft: boolean;
  wearable?: ReactNode;
  choice?: ToolChoice;
  change: (choice: ToolChoice) => void;
};

const byName = [...connectors].sort((a, b) => providers[a].localeCompare(providers[b]));

export function AssistantTools({
  review: { proposal, draft, choice, change, wearable },
  data,
  connect,
  quota,
}: {
  review: ToolReview;
  data?: Connections;
  connect: (row: OpenSource) => void;
  quota: (source: "codex" | "claude") => void;
}) {
  const field = useId();
  const picker = useRef<HTMLSelectElement>(null);
  const suggested = proposal.tools ?? [];
  const { manual, selected } = choice ?? { manual: proposal.tracking === "manual", selected: suggested };
  const full = selected.length >= 12;
  return (
    <>
      <label className="az-policy">
        Tracking for this plan
        <select
          value={manual ? "manual" : "include"}
          onChange={(e) => change({ manual: e.target.value === "manual", selected })}
        >
          <option value="manual">By hand</option>
          <option value="include">Include tools</option>
        </select>
      </label>
      {manual ? (
        <small role="status">
          {selected.length
            ? "By hand takes priority. Left out of this plan until you include tools — " +
              selected.map((tool) => providers[tool]).join(", ") +
              "."
            : "No tools selected. You can include tools here or connect later in Integrations."}{" "}
          Existing connections stay as they are.
          {wearable && " Record readings in Personal Status after setup or include tools for wearable setup."}
        </small>
      ) : (
        <>
          <small id={field}>
            Select tools to help Atlas choose widgets. Nothing connects automatically. Home can combine all
            enabled sources. Connections you approve here take effect immediately, even if you leave setup.
          </small>
          {wearable && <Fold title="Set up a wearable">{wearable}</Fold>}
          <label className="az-policy">
            Add a tool
            <select
              ref={picker}
              disabled={full}
              aria-describedby={field}
              value=""
              onChange={(e) => {
                const tool = e.target.value as Source;
                if (tool && !selected.includes(tool) && !full)
                  change({ manual, selected: [tool, ...selected] });
              }}
            >
              <option value="" disabled>
                {full ? "Remove one to add another" : "Choose a tool…"}
              </option>
              {byName
                .filter((tool) => !selected.includes(tool))
                .map((tool) => (
                  <option key={tool} value={tool}>
                    {providers[tool]}
                  </option>
                ))}
            </select>
          </label>
          {selected.map((source) => {
            const origin = !suggested.includes(source)
              ? "Added by you"
              : draft
                ? "From saved draft"
                : "In proposal";
            const remove = () => {
              change({ manual, selected: selected.filter((item) => item !== source) });
              requestAnimationFrame(() => picker.current?.focus());
            };
            return data ? (
              <ConnectOptions
                key={source}
                {...{ data, source, connect, quota }}
                intent={{ origin, remove }}
              />
            ) : (
              <div className="az-between" key={source}>
                <span>
                  {providers[source]} · {origin}
                </span>
                <button
                  type="button"
                  className="st-link"
                  aria-label={"Remove " + providers[source] + " from plan"}
                  onClick={remove}
                >
                  Remove
                </button>
              </div>
            );
          })}
          {!!selected.length && (
            <small>
              Removing a tool here only changes this plan. Manage active connections in Integrations.
            </small>
          )}
        </>
      )}
    </>
  );
}
