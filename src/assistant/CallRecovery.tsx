import { useEffect, useState } from "react";
import { PhoneOff, RefreshCw } from "lucide-react";
import { workspaceRequest } from "./device-client";
import type { Snapshot } from "./contracts";

export function CallRecovery({
  s,
  remote,
  path,
  refresh,
}: {
  s: Snapshot;
  remote: boolean;
  path: string;
  refresh: () => Promise<unknown>;
}) {
  const [busy, wait] = useState(false);
  const [message, say] = useState("");
  const detail = s.recovery;
  const [observed, remember] = useState(false);
  useEffect(() => {
    if (s.call) remember(true);
  }, [s.call]);
  if (!s.call)
    return observed ? (
      <div className="aa-recover-call" role="status">
        No open call. Return to the conversation to start another.
      </div>
    ) : null;
  const pending = s.call === "unconfirmed";
  const when = (date: number) =>
    new Date(date).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const check = async (end: boolean) => {
    if (busy) return;
    wait(true);
    say("");
    try {
      if (end && detail) {
        await workspaceRequest(path + "/call", "POST", { type: "force", ticket: detail.ticket }, 20000);
      }
    } catch {
      say("The call may have changed. Check its current status before trying again.");
    } finally {
      try {
        await refresh();
      } catch {
        say("Couldn’t reach the Dashboard. Reconnect and verify the call before starting another.");
      }
      wait(false);
    }
  };
  return (
    <section className="aa-recover-call" aria-label="Call recovery" aria-busy={busy}>
      <h3>
        {pending
          ? detail?.saving
            ? "Saving call usage"
            : "Waiting for hangup"
          : s.call === "connecting"
            ? "Connecting a call"
            : "A call is still open"}
      </h3>
      <div role="status">
        {detail && <small>Started at {when(detail.startedAt)}</small>}
        {detail?.saving ? (
          <p>The provider ended the call. Check available disk space if saving keeps failing.</p>
        ) : pending ? (
          <p>Provider hangup is unconfirmed. Charges may continue. Check provider usage.</p>
        ) : s.call === "connecting" ? (
          <p>Wait for this connection to finish before starting another call.</p>
        ) : (
          <p>
            Atlas requests hangup after 25 seconds without browser contact. Ending this call also stops it on
            the original device.
          </p>
        )}
        {detail?.retryAt && (
          <p>
            Automatic retry scheduled for {when(detail.retryAt)} · {detail.attempts}{" "}
            {detail.attempts === 1 ? "attempt" : "attempts"} so far
          </p>
        )}
        {remote && !detail && s.call !== "connecting" && (
          <p>Use the original browser or the computer hosting Atlas to end this call.</p>
        )}
      </div>
      <div className="aa-row">
        {detail && (!pending || detail.retryAt) && (
          <button className="aa-danger" type="button" disabled={busy} onClick={() => void check(true)}>
            <PhoneOff />
            {detail.saving ? "Retry save" : pending ? "Retry hangup" : "End previous call"}
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => void check(false)}>
          <RefreshCw />
          Check status
        </button>
      </div>
      {message && <p role="alert">{message}</p>}
    </section>
  );
}
