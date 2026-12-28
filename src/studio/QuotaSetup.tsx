import { ClaudeStatusLine } from "./ClaudeSetup";
import { desktopQuotaReader, useReaderMark } from "./quota-access";
import { separateReader } from "./quota-boundary";
import { ManualLimit } from "./ManualLimit";
import { usePlannerData } from "./state";
import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { period, quotaPercent, useReportedClock, useQuotaReading } from "../components/home/AiQuota";
import { useStudio, dateStamp, go } from "./state";
import { openGuide } from "./Guide";
import { Modal, Segments } from "./ui";
import type { QuotaResult } from "../quota";

type Provider = "codex" | "claude";
const titles = { codex: "Codex", claude: "Claude Code" };

function quotaAdvice(provider: Provider, result: QuotaResult, desktop: boolean) {
  const { status } = result;
  if (status === "off") return "This reader is off. Follow the setup steps and restart Atlas.";
  if (provider === "claude") {
    if (status === "waiting" || status === "ready")
      return "Waiting for a new window. Check the status line helper path and retry after Claude Code reports an eligible response.";
    return "Couldn’t read a private Claude Code snapshot. Check the helper, OS user, file permissions and system clock.";
  }
  if (status === "waiting") return "Waiting for a fresh report. Check Codex limits again in 30 seconds.";
  if (status === "unsupported" || status === "ready")
    return "No active Codex quota window could be verified. Check your account eligibility or enter an allowance manually.";
  if (result.status === "unavailable" && result.reason === "launch")
    return desktop
      ? "Atlas couldn’t start the selected CLI. Check file permissions or disconnect and reconnect to find it again."
      : "Atlas couldn’t start Codex. Check your installation and restart Atlas with ./atlas --codex.";
  const login = result.status === "unavailable" && result.reason === "login";
  return (
    <>
      {login ? "Check your Codex sign-in." : "Couldn’t contact Codex. Check the CLI version and connection."}{" "}
      Run <code>codex login status</code> for the selected CLI on the computer running Atlas. If signed out, run{" "}
      <code>codex login</code>. Retry after 30 seconds.
    </>
  );
}

export function QuotaSetup({
  close,
  initial = "codex",
  returnToSetup = false,
}: {
  close: () => void;
  initial?: Provider;
  returnToSetup?: boolean;
}) {
  const { workspace, now } = useStudio();
  const planner = usePlannerData();
  const [manual, showManual] = useState(false);
  const [logged, confirm] = useState(false);
  const [provider, select] = useState(initial);
  const desktop = location.hostname === "atlas.invalid";
  const access = desktopQuotaReader(workspace.preview);
  const [busy, setBusy] = useState(false);
  const [notice, explain] = useState<{ provider: Provider; text: string }>();
  const mark = useReaderMark(provider);
  const enabled = workspace.quotaSources[provider] && mark >= 0 && !workspace.preview;
  const claude = provider === "claude";
  const name = titles[provider];
  async function changeAccess() {
    if (!access || busy) return;
    setBusy(true);
    explain(undefined);
    try {
      const result = await access.change();
      if (result === "changed" || result === "current") return;
      if (result === "missing") {
        explain({
          provider,
          text: "No CLI found in common locations. Choose a file or install Codex from developers.openai.com/codex/cli/ and try again.",
        });
        return;
      }
      const text =
        result === "canceled"
          ? "Canceled. Your settings are unchanged."
          : result === "invalid"
            ? "File unavailable or changed. Choose a trusted executable named codex on Linux or codex.exe on Windows."
            : result === "busy"
              ? "Finish the open permission request first."
              : "Couldn’t change access. Check this window is active and try again from the Atlas menu.";
      explain({ provider, text });
    } catch {
      explain({ provider, text: "Couldn’t confirm the change. Check the Atlas menu before retrying." });
    } finally {
      setBusy(false);
    }
  }
  // Never start a CLI request while the user is reading instructions.
  const reading = useQuotaReading(workspace.id, provider, false);
  const result = enabled && reading.data;
  const { clock } = useReportedClock(now, result);
  const active = result && result.status === "ready" ? result.windows.filter((w) => w.reset > clock) : [];
  const steps = (
    <ol className="st-quota-steps">
      <li>
        {claude
          ? "Use a signed-in Claude Code installation that reports subscription limits."
          : "Sign in to the local Codex CLI with an account that reports usage limits."}
      </li>
      {claude && (
        <li>
          {desktop ? (
            "Use Prepare status line below to add the bundled helper. Keep a copy of your current settings."
          ) : (
            <>
              Use Prepare status line below or run <code>./atlas --claude-setup</code> from your Atlas folder.
            </>
          )}
        </li>
      )}
      <li>
        {desktop ? (
          <>
            {access ? "Choose " : "Open the Atlas Dashboard menu (Ctrl+,) and choose "}
            <strong>Connect {name}</strong>. {!claude && "Select your trusted Codex executable."} Confirm
            access for this computer.
          </>
        ) : (
          <>
            After saving edits, stop your running Atlas launcher and start{" "}
            <code>
              ./atlas {claude ? "--claude" : "--codex"}
              {workspace.quotaSources[claude ? "codex" : "claude"] ? (claude ? " --codex" : " --claude") : ""}
            </code>
            .
          </>
        )}
      </li>
      <li>
        {claude
          ? "Check again after Claude Code reports a new eligible session window."
          : "Check the reported limits here or in AI Usage."}
      </li>
    </ol>
  );
  return (
    <Modal title="AI quota setup" close={close}>
      <div className="st-stack">
        <Segments label="Select quota tool" values={titles} value={provider} select={select} />
        <p>Check your remaining subscription allowance. Session imports track token use separately.</p>
        {workspace.preview ? (
          <p className="st-warn">Run Atlas on your computer to connect private accounts.</p>
        ) : (
          <>
            <div className="st-between">
              <strong>{name}</strong>
              <span className="st-badge">{enabled ? "Enabled" : "Off"}</span>
            </div>
            {!desktop && <small>Use the computer running Atlas for these steps.</small>}
            {access && !enabled && !claude ? (
              <small>
                Find Codex on this computer and review its path before connecting. Only approve a CLI you trust.
                Then check limits to verify your account’s allowance.
              </small>
            ) : enabled || claude ? (
              <details className="st-fold" key={provider}>
                <summary>Review {name} setup</summary>
                {steps}
              </details>
            ) : (
              steps
            )}
            {claude && <ClaudeStatusLine enabled={enabled} desktop={desktop} />}
            {enabled && (
              <>
                <small>
                  {claude
                    ? "Reads the local status line snapshot only."
                    : "Checks the signed-in Codex CLI account. It may differ from your desktop sessions. No prompt or coding turn is started."}
                </small>
                <div role="status" className="st-stack">
                  {reading.isFetching ? (
                    "Checking allowance…"
                  ) : reading.isError ? (
                    "Couldn’t reach Atlas. Retry when it’s available."
                  ) : !result ? (
                    claude ? "Ready to check. No reading yet." : "Connected. Check limits to verify your first reading."
                  ) : result.status === "ready" && active.length ? (
                    <>
                      <small>
                        {result.at > clock || clock - result.at > 600_000 ? "Last known" : "Last reading"}
                        {" · "}
                        {dateStamp(result.at)}
                      </small>
                      {active.map((window) => (
                        <div key={window.minutes} className="st-between">
                          <strong>
                            {period(window.minutes)} · {quotaPercent(100 - window.used)} remaining
                          </strong>
                          <small>Resets {dateStamp(window.reset)}</small>
                        </div>
                      ))}
                    </>
                  ) : (
                    <small className="st-warn">{quotaAdvice(provider, result, desktop)}</small>
                  )}
                </div>
                <button
                  className="st-btn primary"
                  disabled={reading.isFetching}
                  onClick={() => void reading.refetch()}
                >
                  <RefreshCw size={15} aria-hidden /> Check {name} limits
                </button>
              </>
            )}
            {access && (
              <>
                <button
                  className={enabled ? "st-btn" : "st-btn primary"}
                  type="button"
                  disabled={busy}
                  data-atlas-quota-access={enabled ? provider + "-disconnect" : claude ? "claude-connect" : "codex-find"}
                  onClick={changeAccess}
                >
                  {busy ? "Check the desktop dialog…" : (enabled ? "Disconnect " : "Connect ") + name}
                </button>
                {!claude && !enabled && (
                  <button type="button" className="st-link" disabled={busy}
                    data-atlas-quota-access="codex-connect" onClick={changeAccess}>
                    Choose file manually
                  </button>
                )}
              </>
            )}
            <small>
              {desktop
                ? access
                  ? !enabled && !claude
                    ? "Choose codex on Linux or codex.exe on Windows. Sign in from your terminal with codex login."
                    : "Disconnecting keeps saved readings on this device."
                  : "Disconnect from the same Atlas menu."
                : "Restart Atlas without " + (claude ? "--claude" : "--codex") + " to stop reading."}{" "}
              {claude && "Restore your previous status line to stop the helper."}
            </small>
            {enabled && (
              <details className="st-fold" key={"account:" + provider}>
                <summary>Switching accounts?</summary>
                <div className="st-stack">
                  <small>
                    Atlas reads no account ID from the quota report. If you switch accounts while connected,
                    start a new chart to hide older {name} readings and exclude them from forecasts in every
                    workspace in this profile. To erase a workspace’s readings, use Clear history in AI Usage.
                  </small>
                  <button
                    className="st-btn"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const stored = separateReader(provider);
                      explain({
                        provider,
                        text: !stored
                          ? "Couldn’t save the change to this device. Clear quota history in Settings before reloading."
                          : claude
                            ? "New chart started. Use Claude Code and check again after a new status line report."
                            : "New chart started. Check Codex limits again in 30 seconds.",
                      });
                    }}
                  >
                    Start a new chart
                  </button>
                </div>
              </details>
            )}
            {notice?.provider === provider && <small role="status">{notice.text}</small>}
          </>
        )}
        {logged ? (
          <small role="status">Saved in AI Usage. Manage your manual readings there.</small>
        ) : (
          <button className="st-link" type="button" disabled={!planner.data} onClick={() => showManual(true)}>
            Enter an allowance manually
          </button>
        )}
        {manual && (
          <ManualLimit
            draft={{}}
            close={() => showManual(false)}
            saved={() => {
              showManual(false);
              confirm(true);
            }}
          />
        )}
        <footer className="st-actions">
          <button type="button" className="st-link" onClick={() => openGuide("quota")}>
            Open quota guide
          </button>
          <button
            type="button"
            className="st-btn"
            onClick={() => {
              close();
              if (!returnToSetup) go("usage");
            }}
          >
            {returnToSetup ? "Back to setup" : "Open AI Usage"}
          </button>
        </footer>
      </div>
    </Modal>
  );
}
