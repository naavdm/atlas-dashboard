import { calendarClock } from "../lib/zoned";
import {
  googleSource,
  googlePermission,
  installedApp,
  type GoogleRequest,
  type GoogleReply,
  type GoogleSource,
} from "@shared/google";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  msPermission,
  publicAppId,
  type MicrosoftRequest,
  type MicrosoftReply,
  type MicrosoftSource,
} from "@shared/microsoft";
import { workspaceRequest } from "../api/workspace";
import { endpoint, useStudio } from "./state";
import { ErrorLine, OutLink } from "./ui";

// User-initiated only. The provider handles login. Token values and PKCE verifiers never enter the page.
// Server-side expiry is authoritative if this tab is suspended.
export function ProviderSignIn({
  source,
  connection,
  expectedRevision,
  grant,
  calendarList,
}: {
  source: MicrosoftSource | GoogleSource;
  connection: string;
  expectedRevision?: string | null;
  calendarList?: boolean;
  grant: (flow?: string) => void;
}) {
  const { workspace } = useStudio();
  const google = googleSource(source);
  const path = endpoint(google ? "google-sign-in" : "microsoft-sign-in", workspace.id);
  const [file, select] = useState<File>();
  type Request = GoogleRequest | MicrosoftRequest;
  type Reply = GoogleReply | MicrosoftReply;
  const [client, app] = useState("");
  const [state, reply] = useState<Reply>();
  const [starting, begin] = useState(false);
  const [error, fail] = useState("");
  const notice = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Permission prompts can resolve after the device code has disappeared.
    // Keep recovery visible inside the phone dialog without stealing focus.
    if (error) notice.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  const generation = useRef(0);
  const current = useRef("");
  const timer = useRef(0);
  const request = (data: Request) => workspaceRequest<Reply>(path, "POST", data, 15000);
  function cancel(flow: string) {
    if (flow) void request({ action: "cancel", flow }).catch(() => undefined);
  }
  function stop() {
    ++generation.current;
    window.clearTimeout(timer.current);
    cancel(current.current);
    current.current = "";
  }
  useEffect(() => stop, [path]);
  function reset() {
    stop();
    reply(undefined);
    select(undefined);
    grant(undefined);
    begin(false);
    fail("");
  }
  async function send(data: Request, active: number) {
    try {
      const result = await request(data);
      if (generation.current !== active) {
        if (result.state !== "canceled") cancel(result.flow);
        return;
      }
      reply(result);
      if (result.state === "waiting") {
        current.current = result.flow;
        timer.current = window.setTimeout(
          () => void send({ action: "check", flow: result.flow }, active),
          result.wait * 1000,
        );
      } else if (result.state === "authorized") grant(result.flow);
    } catch (e) {
      if (generation.current !== active) return;
      reset();
      fail(e instanceof Error ? e.message : "Sign-in interrupted. Try again.");
    } finally {
      if (generation.current === active) begin(false);
    }
  }
  async function startGoogle() {
    if (!file || !googleSource(source)) return;
    const active = ++generation.current;
    begin(true);
    fail("");
    try {
      if (file.size > 32768) throw Error();
      const { installed } = installedApp.parse(JSON.parse(await file.text()));
      if (active !== generation.current) return;
      // Use only the client ID and optional secret. Ignore endpoints in user files.
      await send(
        {
          action: "start",
          connection,
          expectedRevision,
          client: installed.client_id,
          secret: installed.client_secret,
          source,
          calendarList: calendarList && source === "googleCalendar" ? true : undefined,
        },
        active,
      );
      if (active === generation.current) select(undefined);
    } catch {
      if (active === generation.current) {
        begin(false);
        fail("Choose the Desktop app client JSON from Google Cloud, up to 32 KiB.");
      }
    }
  }
  const permission = google
    ? googlePermission(source) +
      (calendarList && source === "googleCalendar" ? " and calendar.calendarlist.readonly" : "")
    : msPermission(source);
  return (
    <div className="st-stack st-ms-signin">
      {error && <div ref={notice}><ErrorLine error={error} /></div>}
      {google && !state && (
        <>
          <small>
            Use your own Google Cloud Desktop app registration with the{" "}
            {source === "google" ? "Tasks" : source === "googleDrive" ? "Drive" : "Calendar"} API enabled.
            Atlas requests {permission} and offline access for renewal. Use the same computer for sign-in.
          </small>
          <OutLink url="https://developers.google.com/identity/protocols/oauth2/native-app">
            Set up a Desktop client
          </OutLink>
          <label>
            Google Desktop client JSON
            <input
              type="file"
              accept=".json,application/json"
              disabled={starting}
              onChange={(e) => {
                select(e.target.files?.[0]);
                fail("");
              }}
            />
          </label>
          <small>
            Only the client ID and optional secret are used. A temporary address on this computer receives
            Google’s reply. Close this dialog to cancel.
          </small>
          <button
            className="st-btn"
            disabled={starting || !file}
            type="button"
            onClick={() => void startGoogle()}
          >
            {starting ? "Preparing sign-in…" : "Start Google sign-in"}
          </button>
        </>
      )}
      {!google && !state && (
        <>
          <small>
            Enable device sign-in on your public client. Atlas requests delegated {permission} and offline
            access for renewal. Microsoft may include basic profile access. Atlas rejects extra service or
            write permissions.
          </small>
          <OutLink url="https://learn.microsoft.com/en-us/entra/identity-platform/scenario-desktop-app-registration">
            Set up a public client
          </OutLink>
          <label>
            Microsoft application ID
            <input
              maxLength={36}
              value={client}
              autoComplete="off"
              placeholder="Application (client) ID"
              disabled={starting}
              spellCheck={false}
              onChange={(e) => {
                app(e.target.value);
                fail("");
              }}
            />
          </label>
          <button
            className="st-btn"
            disabled={starting}
            type="button"
            onClick={() => {
              if (!publicAppId.safeParse(client.trim()).success)
                return fail("Enter the Application (client) ID from your registration.");
              begin(true);
              fail("");
              void send({ action: "start", connection, expectedRevision, client: client.trim(), source }, ++generation.current);
            }}
          >
            {starting ? "Contacting Microsoft…" : "Start Microsoft sign-in"}
          </button>
        </>
      )}
      {state?.state === "waiting" && !("code" in state) && (
        <>
          <small>
            Verify your app name and read permission on Google’s page. Return here when Google finishes.
          </small>
          <OutLink url={state.url}>Open Google sign-in</OutLink>
          <small role="status">
            Waiting for approval · Expires {calendarClock.time.format(state.expires)}
          </small>
        </>
      )}
      {state?.state === "waiting" && "code" in state && (
        <>
          <small>
            Open Microsoft and enter this code only for your own request. Check the app name and permissions.
            Never share this code.
          </small>
          <code className="st-ms-code">{state.code}</code>
          <OutLink url={state.url}>Open Microsoft sign-in</OutLink>
          <small role="status">
            Waiting for approval · Expires {calendarClock.time.format(state.expires)}
          </small>
        </>
      )}
      {state?.state === "authorized" && (
        <p role="status" className="st-good">
          Approved for {permission}.{" "}
          {calendarList ? "Choose a calendar below." : "Save this connection to finish."}
        </p>
      )}
      {state && (
        <button type="button" className="st-link" onClick={reset}>
          Cancel sign-in
        </button>
      )}
    </div>
  );
}
