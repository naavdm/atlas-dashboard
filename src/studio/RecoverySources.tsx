import { useId } from "react";
import type { RecoverySources } from "@shared/recovery";

const policies = {
  paused: "Restore paused",
  exclude: "Without saved sources",
  saved: "Resume saved settings",
} as const;

export function RecoverySourceChoice({
  value,
  choose,
}: {
  value: RecoverySources;
  choose: (next: RecoverySources) => void;
}) {
  const hint = useId();
  return (
    <div>
      <label className="as-name">
        Connections and calendars
        <select
          value={value}
          aria-describedby={hint}
          onChange={(e) => choose(e.target.value as RecoverySources)}
        >
          {Object.entries(policies).map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
      </label>
      <small id={hint} role="status" className="recovery-source-hint">
        {value === "exclude"
          ? "Skip integrations, subscriptions and imported calendars. Local events, tasks and notes stay."
          : value === "saved"
            ? "Previous connections and subscriptions may start checking again, even if you disconnected them later. Session credentials need reconnecting."
            : "Keep saved connections paused and subscriptions hidden until you enable them again. Imported calendar files keep their visibility."}
      </small>
    </div>
  );
}
