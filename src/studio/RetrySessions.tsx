import { RefreshCw } from "lucide-react";
import type { Connection } from "@shared/connections";
import { useConnectionAction, useRetryGate } from "./connections";
import { ErrorLine } from "./ui";

export function RetrySessions({ row, label = "Check again" }: { row: Connection; label?: string }) {
  const { send, busy, error } = useConnectionAction();
  const waiting = useRetryGate(row);
  return (
    <>
      <button
        type="button"
        className="st-link"
        disabled={busy || waiting}
        onClick={() => void send({
          action: "refresh", id: row.config.id, expectedRevision: row.configRevision, force: true,
        })}
      >
        <RefreshCw size={14} aria-hidden /> {busy ? "Checking…" : waiting ? "Retry shortly" : label}
      </button>
      <ErrorLine error={error} />
    </>
  );
}
