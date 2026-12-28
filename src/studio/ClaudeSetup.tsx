import { useEffect, useRef, useState } from "react";
import { Check, Copy, FileCode2 } from "lucide-react";
import type { ClaudeSetup } from "../claude-setup";
import { workspaceRequest } from "../api/workspace";
import { useQuotaReading, useReportedClock } from "../components/home/AiQuota";
import { useStudio } from "./state";
import { ErrorLine } from "./ui";

function Snippet({ setup }: { setup: ClaudeSetup }) {
  const { command, windows, status } = setup;
  const [shell, choose] = useState(windows ? "powershell" : "bash");
  const [feedback, notify] = useState<"copied" | "select">();
  const field = useRef<HTMLTextAreaElement>(null);
  const custom = status === "custom";
  const config = JSON.stringify({ statusLine: { type: "command", command } }, null, 2);
  const text = custom
    ? shell === "bash"
      ? 'printf \'%s\' "$rawJson" | ' + command + " --quiet || true"
      : "$rawJson | " + (windows ? "" : "& ") + command + " --quiet"
    : status === "merge" ? config.slice(2, -2).trimStart() : config;
  async function copy(event: React.MouseEvent<HTMLButtonElement>) {
    const button = event.currentTarget;
    const input = field.current;
    try {
      if (location.hostname === "atlas.invalid") {
        // The sandboxed desktop window denies the asynchronous clipboard API.
        // Copy only the visible selection during a real button activation.
        if (!event.isTrusted || !input || !document.hasFocus()) return;
        input.focus({ preventScroll: true });
        input.select();
        if (!document.execCommand("copy")) throw Error();
        button.focus({ preventScroll: true });
      } else {
        await navigator.clipboard.writeText(text);
      }
      notify("copied");
    } catch {
      field.current?.focus();
      field.current?.select();
      notify("select");
    }
  }
  if (status === "unknown")
    return (
      <>
        <strong>Check your settings manually</strong>
        <small>
          Atlas couldn’t verify the default file. Check your Claude config folder, permissions
          and JSON, then recheck settings. If you use another folder, follow the quota guide.
          Keep your existing status line.
        </small>
      </>
    );
  if (status === "installed")
    return <small className="st-good">Atlas is already in your status line settings.</small>;
  return (
    <>
      {custom ? (
        <>
          <strong>Keep your current status line</strong>
          <small>
            Leave the existing command in place. If you maintain its script, save the original input JSON
            in <code>$rawJson</code> and add this line before printing your usual output.
            Back up the script first. For other setups, open the quota guide.
          </small>
          <label>
            Existing script
            <select value={shell} onChange={(e) => { choose(e.target.value); notify(undefined); }}>
              <option value="bash">Bash</option>
              {windows && <option value="powershell">PowerShell</option>}
            </select>
          </label>
        </>
      ) : (
        <small>
          {status === "new"
            ? "Create ~/.claude/settings.json with this JSON, or use it in an empty settings file."
            : "Back up ~/.claude/settings.json. Paste this property immediately inside the opening brace and add a comma after it. Keep the other settings."}
        </small>
      )}
      <label>
        {custom ? "Silent helper" : "Claude Code settings"}
        <textarea readOnly ref={field} spellCheck={false} rows={custom ? 3 : 6} value={text} />
      </label>
      <button type="button" className="st-btn" onClick={copy}>
        {feedback === "copied" ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
        {custom ? "Copy helper line" : "Copy configuration"}
      </button>
      <small role="status">
        {feedback === "copied" ? "Copied. Your files are unchanged."
          : feedback === "select" ? "Copy the selected text using your device’s Copy action."
          : "The snippet includes the helper’s local path."}
      </small>
    </>
  );
}

function VerifyReport({ since }: { since: number }) {
  const { workspace, now, masked } = useStudio();
  const { data, isError, refetch } = useQuotaReading(workspace.id, "claude", false);
  const { clock } = useReportedClock(now, data);
  const [until, watch] = useState<number>();
  const fresh = !isError && data?.status === "ready" && data.at >= since &&
    data.at <= clock && clock - data.at <= 600_000 && data.windows.some((w) => w.reset > clock);
  const running = !!until && !fresh && until > clock;
  useEffect(() => {
    if (fresh && until) watch(undefined);
    if (!running || !until || masked) return;
    const deadline = until;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const cancel = () => {
      stopped = true;
      clearTimeout(timer);
    };
    const stop = () => {
      cancel();
      watch(0);
    };
    async function check() {
      if (stopped || document.hidden || Date.now() >= deadline) return stop();
      const result = await refetch({ cancelRefetch: false });
      if (stopped) return;
      if (result.isError || result.data?.status === "off" || Date.now() >= deadline) return stop();
      timer = setTimeout(check, 5000);
    }
    document.addEventListener("visibilitychange", stop);
    void check();
    return () => {
      cancel();
      document.removeEventListener("visibilitychange", stop);
    };
  }, [fresh, running, until, refetch, masked]);
  return (
    <>
      <small role="status" className={fresh ? "st-good" : ""}>
        {fresh ? "New quota reading verified. See your remaining limits below."
          : running ? "Waiting for a new local report. This stops after two minutes."
          : until !== undefined ? "Check stopped. No new reading verified. Check the helper path and account eligibility."
          : "Only a new report verifies setup. Atlas won’t send a prompt."}
      </small>
      {!fresh && (
        <button type="button" className="st-btn" disabled={masked}
          onClick={() => watch(running ? undefined : Date.now() + 120_000)}>
          {running ? "Stop checking" : "Watch for a new reading"}
        </button>
      )}
    </>
  );
}

export function ClaudeStatusLine({ enabled, desktop }: { enabled: boolean; desktop: boolean }) {
  const { workspace, masked } = useStudio();
  const [setup, setSetup] = useState<ClaudeSetup>();
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  async function prepare() {
    setBusy(true);
    fail("");
    setSetup(undefined);
    try {
      setSetup(await workspaceRequest<ClaudeSetup>(
        "/atlas/owner/claude-setup/" + workspace.id, "POST", { action: "prepare" },
      ));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (masked || workspace.preview) return null;
  return (
    <section className="st-claude-setup st-stack" aria-label="Claude Code status line">
      {!setup && (
        <small>Check ~/.claude/settings.json for a status line and generate instructions for this computer. Atlas only reads the file.</small>
      )}
      <button type="button" className={setup ? "st-link" : "st-btn"} disabled={busy} onClick={prepare}>
        <FileCode2 size={16} aria-hidden />
        {busy ? "Checking settings…" : setup ? "Recheck settings" : "Prepare status line"}
      </button>
      <ErrorLine error={error} />
      {setup && (
        <>
          <Snippet setup={setup} />
          {setup.status !== "unknown" && (
            <small>
              {desktop && "Make sure node is on your PATH. "}
              Restart Claude Code after editing. Limits appear after an eligible response.
            </small>
          )}
          {enabled ? <VerifyReport since={setup.preparedAt} /> : (
            <small>{desktop ? "Enable Claude Code below to verify a reading." : "Restart Atlas with --claude to check readings."}</small>
          )}
        </>
      )}
    </section>
  );
}
