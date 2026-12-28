import { AgentConnection } from "./AgentConnection";
import { remaining } from "./allowance";
import { Chapter, NextCheckpoint, WorkSummary } from "./CheckpointPanel";
import { publicResult } from "./checkpoints";
import { numberedPage, reviewPages } from "./archive";
import { CodexImport } from "./CodexImport";
import { TrackerImport } from "./TrackerImport";
import { References } from "./ChatReferences";
import { BrowserChats } from "./BrowserChats";
import { chatUrl } from "./browser-types";
import { ChatActivity } from "./ChatActivity";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { workspaceRequest } from "./device-client";
import { type DeviceAccess, codexLink, previousLinks, type CodexLink, type CodexUpdate } from "./contracts";
import { Check, X, RefreshCw, Square } from "lucide-react";
import { legacyNotes, activeJob, type Snapshot, type Command, type Settings } from "./contracts";

type Props = { s: Snapshot; write: (c: Command) => Promise<Snapshot> };

function FirstConnection() {
  const [copy, state] = useState<"ready" | "done" | "failed">("ready");
  const command = "./atlas --assistant-setup";
  return (
    <section className="aa-first-connection" aria-label="Connect your first model">
      <h3>Connect your first model</h3>
      <p>Use live voice, text on this computer or OpenAI text. You can also keep using Atlas offline.</p>
      <ol>
        <li>Finish your work and stop the Linux launcher with Ctrl+C.</li>
        <li>In the same folder, run this command in a private terminal.</li>
      </ol>
      <div>
        <code>{command}</code>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(command);
              state("done");
            } catch {
              state("failed");
            }
          }}
        >
          Copy command
        </button>
      </div>
      {copy !== "ready" && (
        <p role="status">{copy === "done" ? "Command copied." : "Select the command above and copy it."}</p>
      )}
      <ol start={3}>
        <li>Check the workspace, choose your models and enter keys only in the terminal. Input is hidden.</li>
        <li>Reopen Atlas. Review daily limits and sharing, then enable the features you want.</li>
      </ol>
    </section>
  );
}

function SetupCheck({ s, workspace, guide }: { s: Snapshot; workspace: string; guide: () => void }) {
  const { config: c, settings } = s;
  const check = c.setup;
  if (!check) return null;
  const file = {
    absent:
      "Local mode is ready. No provider file was found.",
    access:
      "Atlas couldn’t safely read the setup file. Use a regular file owned by you, under 64 KB, with owner-only permissions (0600).",
    invalid:
      "Check the format of assistant-providers.json. Use valid JSON and the field types in the setup guide.",
    unlinked:
      "No setup matches this workspace. Check the workspace ID in your private file before enabling a model.",
    matched: "The private file matches this workspace.",
    preview: "This preview keeps providers off. Use the private Linux launcher for live calls.",
  }[check.file];
  const status = (configured: boolean, enabled: boolean) =>
    configured ? (enabled ? "Enabled" : "Configured · off") : "Not configured";
  const issue = check.voiceProblem || check.textProblem || check.agentsProblem;
  return (
    <details className="aa-checkup" open={issue || (!c.voice && !c.text)}>
      <summary>Connection check</summary>
      <p>{check.windows
        ? "Windows desktop runs the assistant in local mode. Your tasks, notes and project summaries stay available. Private provider files, live voice, the chat bridge and device pairing require the Linux browser launcher."
        : file}</p>
      {check.file === "absent" && !check.desktop && !check.windows && (
        settings.voice || settings.text ? (
          <p>Switch off voice and the text model below, then save preferences to start setup.</p>
        ) : <FirstConnection />
      )}
      <dl>
        <dt>Voice</dt>
        <dd>
          {check.desktop
            ? "Blocked in desktop app"
            : check.voiceProblem
              ? "Check API key format"
              : status(c.voice, settings.voice)}
        </dd>
        <dt>Text model</dt>
        <dd>{check.textProblem ? "Check model, address and key" : status(!!c.text, settings.text)}</dd>
        <dt>Agent routes</dt>
        <dd>
          {Object.keys(c.agents).length} configured{check.agentsProblem && " · check routes and keys"}
        </dd>
        <dt>Codex</dt>
        <dd>{c.codexInvalid ? "Check chat links" : status(c.codex.length > 0, !!settings.readCodex)}</dd>
        <dt>ChatGPT</dt>
        <dd>{c.bridge ? "Connector configured" : c.catalogue ? "Activity only" : "Not configured"}</dd>
      </dl>
      <p>Shows saved settings only. No account, payment or microphone test runs here.</p>
      {check.desktop && !check.windows && <p>Use the Linux browser launcher for microphone access and companion devices.</p>}
      {check.file !== "preview" && !check.windows && (
        <>
          <p>
            Workspace ID <code>{workspace}</code>
          </p>
          {check.file !== "absent" && (
            <p>
              Keep keys out of messages. After editing your private file, reopen Atlas. Choose what to enable
              and save preferences.
            </p>
          )}
        </>
      )}
      <button onClick={guide}>Open setup guide</button>
    </details>
  );
}

export function Preferences({
  s,
  workspace,
  write,
  done,
  guide,
}: { guide: () => void; workspace: string; done: () => void } & Props) {
  const surface = useRef<HTMLElement>(null);
  const [saving, setSaving] = useState(false);
  const commit = async (command: Extract<Command, { type: "settings" | "clear" }>) => {
    if (saving) return;
    setSaving(true);
    try {
      await write(command);
      // The owner may have changed screens while the request was in flight.
      // Only the original, still open preference screen can navigate on success.
      if (surface.current?.closest("dialog[open]")) done();
    } catch {
      // The parent displays the save error and refreshes the current snapshot.
    } finally {
      if (surface.current) setSaving(false);
    }
  };
  const [values, set] = useState(s.settings),
    [erase, confirm] = useState("");
  const change = (x: Partial<Settings>) => {
    const next = { ...values, ...x };
    if (!next.share) delete next.shareReferences;
    if (!next.share) delete next.shareDay;
    if (!next.share) delete next.shareTasks;
    if (!next.share) delete next.shareAgentChecks;
    if (!next.share) delete next.sharePurpose;
    if (!next.share) delete next.shareResults;
    if (!next.share || !next.shareMemory) delete next.shareMemory;
    if (!next.share || !s.config.catalogue) next.shareChatGPT = false;
    if (!next.share || !s.config.bridge) next.shareBrowser = false;
    if (!next.share || !next.readCodex) next.shareCodex = false;
    set(next);
  };
  const toggle = (
    key:
      | "text"
      | "voice"
      | "share"
      | "saveCalls"
      | "widget"
      | "readCodex"
      | "shareDay"
      | "shareTasks"
      | "shareAgentChecks"
      | "sharePurpose"
      | "shareResults"
      | "shareMemory"
      | "shareCodex"
      | "shareReferences"
      | "shareChatGPT"
      | "shareBrowser",
    text: string,
    disabled = false,
  ) => (
    <label className="aa-toggle">
      <input
        type="checkbox"
        checked={!!values[key]}
        disabled={disabled && !values[key]}
        onChange={(e) => change({ [key]: e.target.checked })}
      />
      {text}
    </label>
  );
  return (
    <section className="aa-options" ref={surface} aria-busy={saving}>
      <h2>Voice & privacy</h2>
      <p>
        Local mode reads your tracker. Connected models can incur charges. A call starts only when you choose
        Talk to Atlas.
      </p>
      <SetupCheck s={s} workspace={workspace} guide={guide} />
      <fieldset disabled={!!s.call || saving}>
        {toggle("voice", "Allow paid live calls · GPT-Live-1.1 · Stone", !s.config.voice)}
        <label>
          Minutes per call{" "}
          <input
            type="number"
            min={1}
            max={60}
            value={values.minutes || ""}
            onChange={(e) => change({ minutes: Number(e.target.value) })}
          />
        </label>
        <p>
          One minute of silence ends the call. A brief interruption mutes audio while Atlas checks the same
          call. Charges may continue until hangup. Hiding this tab pauses a regular call for up to 15 seconds.
          Hands-free mode keeps audio active where supported.
        </p>
        {toggle("text", s.config.text ? "Use " + s.config.text : "Text model unavailable", !s.config.text)}
        <details>
          <summary>Daily limits</summary>
          <p>
            Optional, shared across your devices. Clear a field for no daily limit. The Dashboard computer
            resets the allowance at midnight.
          </p>
          <label>
            Voice minutes per day
            <input
              type="number"
              min={1}
              max={1440}
              inputMode="numeric"
              placeholder="No limit"
              value={values.dailyVoice ?? ""}
              onChange={(e) =>
                change({ dailyVoice: e.target.value === "" ? undefined : Number(e.target.value) })
              }
            />
          </label>
          <label>
            Model requests per day
            <input
              type="number"
              min={1}
              max={10000}
              inputMode="numeric"
              placeholder="No limit"
              value={values.dailyText ?? ""}
              onChange={(e) =>
                change({ dailyText: e.target.value === "" ? undefined : Number(e.target.value) })
              }
            />
          </label>
          <p>
            A call can use only the remaining time. Its allowance stays reserved until the end is confirmed.
            Text and image requests count even if the answer is lost. Worker charges are separate.
          </p>
        </details>
        {toggle("share", "Share selected context with enabled models")}
        <p>
          Includes your profile, priorities, upcoming event, selected project, recent messages and decisions.
          Live tools may access other projects by name, save decisions, open visuals and prepare drafts.
          Follow-ups stay in Atlas until you add them to Tasks on the host Dashboard. Images are shared only
          when you choose. During a call, Share once sends the previews you review. In text chat, Send image
          once sends the whole first picture, including areas outside the zoom.
        </p>
        {toggle("sharePurpose", "Include the project description when discussing a project", !values.share)}
        <p>Optional. Up to 480 characters, including imported goals and notes, for the selected or requested project. Paired browsers can also see these excerpts when enabled.</p>
        {(Object.keys(s.config.agents).length>0 || values.shareAgentChecks) && (
          <>
            {toggle("shareAgentChecks", "Let live voice check project agents", !values.share)}
            <p>
              On request, check one agent’s project, session and time limit. Voice gets the result and time,
              without private connection details. Paired browsers also need model and work access.
            </p>
          </>
        )}
        {toggle("shareResults", "Let live voice read agent result excerpts and tool names", !values.share)}
        <p>
          On request, share up to 800 characters per result. Browser and Codex results still need their own
          sharing settings. Status and review state use the general context setting.
        </p>
        {toggle(
          "shareDay",
          "Let live voice and paired devices with model access check today’s plan",
          !values.share,
        )}
        <p>
          On request, share the next visible appointments and blocks, working hours, task counts and one task
          suggestion. Locations and notes stay private. No booking is made.
        </p>
        {toggle("shareTasks", "Let live voice and approved devices search project tasks", !values.share)}
        <p>
          On request, share matching task titles, dates, estimates, status and prerequisites in one active project.
          Paired devices also need model access. Task descriptions and checklist text stay private.
        </p>
        {toggle("shareMemory", "Let live voice search older history", !values.share)}
        <p>
          Optional. You can also choose excerpts in Saved calls for one new call. With context sharing on,
          Atlas can look up up to four dated excerpts per search in one project. Includes decisions, notes and
          your saved words from earlier calls or messages. Search in History stays local.
        </p>
        {(s.config.bridge || values.shareBrowser) && (
          <>
            <h3>Linked browser conversations</h3>
            {toggle(
              "shareBrowser",
              "Share linked browser chat titles and visible reply excerpts with enabled models",
              !values.share || !s.config.bridge,
            )}
            <p>
              Enable context sharing first. A live call can check one linked chat by name. Each prompt still
              needs separate approval.
            </p>
          </>
        )}
        {!!s.references?.length && (
          <>
            <h3>Saved ChatGPT references</h3>
            {toggle("shareReferences", "Let voice use imported chat titles and dates", !values.share)}
            <p>
              These are saved snapshots. Only the title and dates are available for a spoken project briefing.
            </p>
          </>
        )}
        {(s.config.catalogue || values.shareChatGPT) && (
          <>
            <h3>ChatGPT activity</h3>
            {toggle(
              "shareChatGPT",
              "Share update counts and changed chat titles and dates with enabled models",
              !values.share || !s.config.catalogue,
            )}
            <p>
              Enable context sharing first. Select individual conversations in Agent work on this computer.
              Atlas checks timestamps without reading message contents.
            </p>
          </>
        )}
        {(s.config.codex.length > 0 || values.readCodex || s.config.codexInvalid) && (
          <>
            <h3>Codex desktop</h3>
            {s.config.codexInvalid && (
              <p role="alert">Check the Codex links in your private setup. No chats are available.</p>
            )}
            {toggle("readCodex", "Check linked Codex chats locally", !s.config.codex.length)}
            <p>
              Checks saved replies every two hours and on request. Messages require a separate destination and
              your approval for each draft.
            </p>
            {s.config.queueWarning && <p role="status">{s.config.queueWarning}</p>}
            {s.config.destinations.length > 0 && (
              <p>
                {s.config.destinations.length} desktop destinations enabled. Turning off checks pauses
                tracking. Messages already in Codex remain there.
              </p>
            )}
            {values.readCodex && (
              <>
                {toggle("shareCodex", "Share saved reply excerpts with connected models", !values.share)}
                <p>
                  Requires context sharing. Project status requests can include chat names, tool labels and
                  excerpts from up to four linked replies. A model may repeat details in saved messages.
                </p>
              </>
            )}
          </>
        )}
        {toggle("saveCalls", "Save private call transcripts here")}
        {toggle("widget", "Show a briefing shortcut on Home")}
        <label>
          Private profile
          <textarea
            value={values.profile}
            maxLength={1200}
            onChange={(e) => change({ profile: e.target.value })}
            placeholder="What should Atlas know about you?"
          />
        </label>
        <button
          className="aa-main"
          disabled={
            !Number.isInteger(values.minutes) ||
            values.minutes < 1 ||
            values.minutes > 60 ||
            (values.dailyVoice !== undefined &&
              (!Number.isInteger(values.dailyVoice) || values.dailyVoice < 1 || values.dailyVoice > 1440)) ||
            (values.dailyText !== undefined &&
              (!Number.isInteger(values.dailyText) || values.dailyText < 1 || values.dailyText > 10000))
          }
          onClick={() => void commit({ type: "settings", value: values })}
        >
          Save preferences
        </button>
      </fieldset>
      <h3>Recorded usage</h3>
      {s.available && remaining(s.available) && (
        <p>
          {remaining(s.available)} left under today’s limits · {s.available.day}. See AI Usage → Atlas
          assistant.
        </p>
      )}
      <p>
        {s.usage.calls} closed calls · {Math.ceil(s.usage.seconds / 60)} min elapsed · {s.usage.turns} text
        replies · {s.usage.tokens} reported text tokens. Check your provider for actual charges.
      </p>
      <details>
        <summary>Erase assistant data</summary>
        <p>
          Removes the journal, decisions, follow-ups, visuals, receipts, usage and preferences for this
          workspace. Tasks already created, project records and provider credentials remain.
        </p>
        <input
          placeholder="Type ERASE"
          aria-label="Confirm erase"
          value={erase}
          onChange={(e) => confirm(e.target.value)}
        />
        <button
          disabled={saving || erase !== "ERASE"}
          onClick={() => void commit({ type: "clear", confirm: "ERASE" })}
        >
          Erase local journal
        </button>
      </details>
    </section>
  );
}

export function ImportCall({
  project,
  name,
  write,
}: {
  project: string;
  name: string;
  write: Props["write"];
}) {
  const [notes, load] = useState<string[]>([]),
    [preview, review] = useState<ReturnType<typeof reviewPages>>(),
    [selected, select] = useState<number[]>([]),
    [message, notify] = useState(""),
    [saving, save] = useState(false),
    [question, filter] = useState(""),
    [only, limit] = useState(false),
    [start, move] = useState(0);
  const request = useRef(0);
  const reset = () => {
    request.current++;
    filter("");
    limit(false);
    move(0);
    load([]);
    review(undefined);
    select([]);
    notify("");
  };
  const show = async (files: File[]) => {
    reset();
    if (!files.length) return;
    const key = request.current;
    try {
      if (
        files.length > 256 ||
        files.some((f) => f.size > 500000) ||
        files.reduce((sum, f) => sum + f.size, 0) > 2500000
      )
        throw Error();
      const pages = await Promise.all(files.map(async (f) => JSON.parse(await f.text())));
      if (key !== request.current) return;
      if (pages.length === 1 && !numberedPage(pages[0])) load(legacyNotes(pages[0]));
      else review(reviewPages(pages));
    } catch {
      if (key === request.current)
        notify(
          "Use pages from one call and one revision. Check for sensitive content and use up to 256 JSON files, 500 KB each and 2.5 MB total.",
        );
    }
  };
  const submit = async () => {
    if (!selected.length || saving) return;
    const pick = (_: unknown, i: number) => selected.includes(i);
    save(true);
    try {
      await write(
        preview
          ? {
              type: "archiveCall",
              project,
              name,
              review: { call: preview.call, lines: preview.lines.filter(pick) },
            }
          : { type: "import", project, notes: notes.filter(pick) },
      );
      reset();
      notify(
        preview
          ? "Reviewed speech saved. Open Saved calls → Imported calls to continue. Existing copies were kept once."
          : "Reviewed excerpts saved. Existing copies were kept once.",
      );
    } catch {
      notify("Couldn’t save these excerpts. Check the workspace, call revision and selected entries.");
    } finally {
      save(false);
    }
  };
  const count = preview ? preview.lines.length : notes.length;
  const query = question.trim().toLowerCase();
  const matches = Array.from({ length: count }, (_, i) => i).filter((i) =>
    only
      ? selected.includes(i)
      : !query || (preview ? preview.lines[i].delta : notes[i]).toLowerCase().includes(query),
  );
  const offset = Math.min(start, Math.max(0, Math.floor((matches.length - 1) / 12) * 12));
  const visible = matches.slice(offset, offset + 12);
  const added = visible.filter((i) => !selected.includes(i));
  return (
    <details
      className="aa-import"
      onToggle={(e) => {
        if (!e.currentTarget.open && !saving) reset();
      }}
    >
      <summary>Import a private Atlas call</summary>
      <p>
        {preview || notes.length ? "Review entries for " : "Choose JSON pages from one call for "}
        <strong>{name || "No project"}</strong>.
      </p>
      <input
        type="file"
        multiple
        disabled={saving}
        aria-label="Previous call JSON"
        accept=".json,application/json"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void show(files);
        }}
      />
      {preview && (
        <div className="aa-import-summary">
          <strong>{new Date(preview.call.startedAt).toLocaleString()}</strong>
          <p>
            {count} of {preview.call.retainedLines} entries available for review.{" "}
            {preview.call.coverage !== "saved_from_start" && "The source was already partial."}
          </p>
          {!!(preview.incomplete + preview.missing) && (
            <p role="status">
              {preview.incomplete} incomplete and {preview.missing} missing. Choose all matching files
              together to recover more.
            </p>
          )}
          {!!preview.excluded && (
            <p role="status">Excluded {preview.excluded} sensitive or invalid entries.</p>
          )}
          <p>
            Only selected entries will be saved. Paired devices can read them. You choose when to share them
            on a call.
          </p>
        </div>
      )}
      {!!notes.length && (
        <p>
          These older excerpts have no page positions. Save selected entries as notes. They can enter future
          shared context.
        </p>
      )}
      {!!count && (
        <>
          {count > 12 && (
            <div className="aa-import-search">
              <input
                autoComplete="off"
                type="search"
                value={question}
                placeholder="Find words in this call"
                aria-label="Find words in this call"
                disabled={saving || only}
                onChange={(e) => {
                  filter(e.target.value);
                  move(0);
                }}
              />
              <div className="aa-row">
                <button
                  disabled={saving || (!selected.length && !only)}
                  aria-pressed={only}
                  onClick={() => {
                    limit(!only);
                    move(0);
                  }}
                >
                  {only ? "All entries" : "Review selection"}
                </button>
                <button
                  disabled={saving || !added.length || selected.length + added.length > 50}
                  onClick={() => select([...selected, ...added])}
                >
                  Select this page
                </button>
              </div>
              <div className="aa-row">
                <button disabled={!offset} onClick={() => move(offset - 12)}>
                  Previous
                </button>
                <span role="status">
                  {visible.length
                    ? offset + 1 + "–" + (offset + visible.length) + " of " + matches.length
                    : "No matches"}
                </span>
                <button disabled={offset + 12 >= matches.length} onClick={() => move(offset + 12)}>
                  Next
                </button>
              </div>
            </div>
          )}
          <div
            className="aa-import-list"
            key={JSON.stringify([offset, query, only])}
            role="group"
            aria-label="Review call entries"
            tabIndex={0}
          >
            {visible.map((i) => {
              const row = preview?.lines[i];
              return (
                <label className="aa-toggle" key={i}>
                  <input
                    type="checkbox"
                    checked={selected.includes(i)}
                    disabled={saving || (selected.length >= 50 && !selected.includes(i))}
                    onChange={(e) =>
                      select(e.target.checked ? [...selected, i] : selected.filter((n) => n !== i))
                    }
                  />
                  {row && preview ? (
                    <span>
                      <small>
                        {row.role === "user" ? "You" : "Atlas"}
                        {row.source ? " · typed" : ""} ·{" "}
                        {new Date(Date.parse(preview.call.startedAt) + row.startMs).toLocaleTimeString()}
                      </small>
                      {row.delta}
                    </span>
                  ) : (
                    notes[i]
                  )}
                </label>
              );
            })}
          </div>
          <div className="aa-row">
            <button disabled={saving || !selected.length} onClick={() => void submit()}>
              {preview ? "Save selected speech" : "Save selected notes"} ({selected.length})
            </button>
            <button disabled={saving} onClick={reset}>
              Cancel import
            </button>
          </div>
          {count > 50 && (
            <p>Save up to 50 at a time. Reopening the same pages keeps only one copy per entry.</p>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
function CodexSetup({ project, workspace, name }: { project: string; workspace: string; name: string }) {
  const [writable, allow] = useState<string[]>([]);
  const [picked, pick] = useState<CodexLink[]>([]),
    [previous, load] = useState<CodexLink[]>([]);
  const [thread, changeThread] = useState(""),
    [title, changeTitle] = useState(""),
    [cwd, changeFolder] = useState("");
  const [error, warn] = useState("");
  const request = useRef(0);
  const add = (l: CodexLink) => {
    if (picked.some((p) => p.thread === l.thread)) {
      warn("Already selected.");
      return;
    }
    if (picked.length >= 12) {
      warn("Choose up to 12 chats per project.");
      return;
    }
    pick([...picked, l]);
    warn("");
  };
  const remove = (thread: string) => {
    allow(writable.filter((t) => t !== thread));
    pick(picked.filter((p) => p.thread !== thread));
    warn("");
  };
  const reset = () => {
    request.current++;
    load([]);
    pick([]);
    allow([]);
    warn("");
    changeThread("");
    changeTitle("");
    changeFolder("");
  };
  return (
    <details
      onToggle={(e) => {
        if (!e.currentTarget.open) reset();
      }}
    >
      <summary>Prepare Codex links for {name}</summary>
      <div className="aa-link-builder">
        <p>
          Prepare private settings for the Linux browser edition. Nothing is connected until you install the
          settings and enable local checks.
        </p>
        <label>
          Previous Atlas read targets
          <input
            type="file"
            accept=".json,application/json"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              const id = ++request.current;
              load([]);
              warn("");
              try {
                if (file.size > 128000) throw Error();
                const links = previousLinks(JSON.parse(await file.text()), project, name);
                if (request.current !== id) return;
                load(links);
                if (!links.length) warn("No local chats matched this project name.");
              } catch {
                if (request.current === id) warn("Choose the original Atlas Codex read targets file.");
              }
            }}
          />
        </label>
        <p>The browser checks this file locally. Choose only the chats you want to follow.</p>
        {previous.map((l) => (
          <label key={l.thread} className="aa-toggle">
            <input
              type="checkbox"
              checked={picked.some((p) => p.thread === l.thread)}
              onChange={(e) => (e.target.checked ? add(l) : remove(l.thread))}
            />
            <span>
              {l.title}
              <small>{l.thread}</small>
            </span>
          </label>
        ))}
        <details>
          <summary>Enter a chat manually</summary>
          <label>
            Codex thread link or ID
            <input autoComplete="off" value={thread} onChange={(e) => changeThread(e.target.value)} />
          </label>
          <label>
            Exact chat title
            <input
              autoComplete="off"
              value={title}
              onChange={(e) => changeTitle(e.target.value)}
              maxLength={200}
            />
          </label>
          <label>
            Chat working folder
            <input
              autoComplete="off"
              value={cwd}
              onChange={(e) => changeFolder(e.target.value)}
              placeholder="/home/me/project"
              maxLength={4096}
            />
          </label>
          <button
            type="button"
            onClick={() => {
              const parsed = codexLink.safeParse({
                project,
                thread: thread.trim().replace(/^codex:\/\/threads\//, ""),
                title,
                cwd,
              });
              if (!parsed.success) {
                warn("Enter the thread ID, chat title and full Linux folder path.");
                return;
              }
              add(parsed.data);
              changeThread("");
              changeTitle("");
            }}
          >
            Add to selection
          </button>
        </details>
        {picked.map((l) => (
          <div key={l.thread}>
            <button type="button" onClick={() => remove(l.thread)}>
              Remove {l.title}
            </button>
            <label className="aa-toggle">
              <input
                type="checkbox"
                checked={writable.includes(l.thread)}
                onChange={(e) =>
                  allow(e.target.checked ? [...writable, l.thread] : writable.filter((t) => t !== l.thread))
                }
              />
              Allow individually approved messages to {l.title}
            </label>
          </div>
        ))}
        {error && <p role="status">{error}</p>}
        {picked.length > 0 && (
          <>
            <label>
              Private setup preview
              <textarea
                readOnly
                rows={8}
                spellCheck={false}
                onFocus={(e) => e.currentTarget.select()}
                value={JSON.stringify(
                  {
                    ATLAS_ASSISTANT_WORKSPACE: workspace,
                    ATLAS_ASSISTANT_CODEX: picked,
                    ...(writable.length ? { ATLAS_ASSISTANT_CODEX_QUEUE: writable } : {}),
                  },
                  null,
                  2,
                )}
              />
            </label>
            {writable.length > 0 && (
              <p>
                For approved messages, launch with <code>./atlas --codex-queue</code> on your desktop. Queued
                work can run later and use your Codex allowance.
              </p>
            )}
            <p>
              On your own computer, keep this in the private assistant-providers.json file. For an existing
              setup, add just the new entries to its chat list. Keep the existing keys. Reopen Atlas and turn
              on local checks in Voice &amp; privacy.
            </p>
          </>
        )}
      </div>
    </details>
  );
}
export function CodexSources({
  project,
  path,
  expandFirst = false,
}: {
  project: string;
  path: string;
  expandFirst?: boolean;
}) {
  const card = useRef<HTMLElement>(null);
  const [data, set] = useState<CodexUpdate[]>(),
    [version, check] = useState(0),
    [error, fail] = useState(false);
  useEffect(() => {
    let live = true;
    set(undefined);
    fail(false);
    void workspaceRequest<CodexUpdate[]>(path + "/codex", "POST", { project })
      .then((rows) => {
        if (live) set(rows);
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
    };
  }, [path, project, version]);
  useEffect(() => {
    if (data && expandFirst) card.current?.scrollIntoView({ block: "nearest" });
  }, [data, expandFirst]);
  return (
    <section ref={card} className="aa-codex" aria-label="Saved Codex replies">
      <div className="aa-row">
        <strong>Codex · saved replies</strong>
        <button
          type="button"
          aria-label="Check linked chats again"
          title="Check linked chats again"
          disabled={!data && !error}
          onClick={() => check(version + 1)}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      {error ? (
        <p role="status">Couldn’t check this project. Review your links and privacy settings.</p>
      ) : !data ? (
        <p role="status">Checking linked chats…</p>
      ) : (
        <>
          <small>Checked {new Date(data[0]?.checked).toLocaleTimeString()} · Live activity unknown</small>
          {data.map((d, i) => (
            <details key={d.thread} open={expandFirst && i === 0}>
              <summary>{d.title}</summary>
              {d.at && <small>Saved {new Date(d.at).toLocaleString()}</small>}
              {d.state === "saved" ? (
                <>
                  <p dir="auto">{d.output}</p>
                  {d.truncated && <small>Excerpt · Open the original to read more.</small>}
                  {d.tools.length > 0 && <small>Recent activity · {d.tools.join(" · ")}</small>}
                </>
              ) : (
                <p>
                  {d.state === "unavailable"
                    ? "Can’t verify this linked chat. Check its title, folder and archive status."
                    : d.state === "withheld"
                      ? "Reply withheld by the privacy filter."
                      : "No confirmed final reply at the end of this chat."}
                </p>
              )}
              {d.state !== "unavailable" && (
                <a href={"codex://threads/" + d.thread} target="_blank" rel="noopener noreferrer">
                  Open in Codex ↗
                </a>
              )}
            </details>
          ))}
        </>
      )}
    </section>
  );
}
export function Work({
  accept,
  remote,
  s,
  project,
  write,
  path,
  workspace,
}: {
  project: string;
  path: string;
  workspace: string;
  remote?: DeviceAccess;
  accept: (s: Snapshot) => unknown;
} & Props) {
  const canAct = !remote || remote.work;
  const panel = useRef<HTMLElement>(null);
  const [destination, jump] = useState("");
  useLayoutEffect(() => {
    if (!destination) return;
    // A save can resolve before React has committed the new receipt. Focus
    // after that render, even when it takes more than one animation frame.
    if (!panel.current?.closest("dialog[open]")) {
      jump("");
      return;
    }
    const target = Array.from(panel.current.querySelectorAll<HTMLElement>("[data-atlas-review]")).find(
      (el) => el.dataset.atlasReview === "job-" + destination,
    );
    if (!target && !s.jobs.some((j) => j.id === destination)) return;
    jump("");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  }, [destination, s.jobs, project]);
  const [prompt, set] = useState(""),
    [minutes, limit] = useState(30);
  const agent = s.config.agents[project];
  const destinations = s.settings.readCodex ? s.config.destinations.filter((d) => d.project === project) : [];
  const [selected, choose] = useState("");
  const routes = [
    ...(agent ? [{ thread: "agent", title: agent }] : []),
    ...(s.browser ?? [])
      .filter((l) => l.project === project && l.connected && l.write)
      .map((l) => ({
        thread: "browser:" + l.grant,
        title: "ChatGPT · " + l.title + " · " + l.thread.slice(-8),
      })),
    ...destinations.map((d) => ({ ...d, title: "Codex · " + d.title + " · " + d.thread.slice(-6) })),
  ];
  const route = routes.length === 1 ? routes[0] : routes.find((d) => d.thread === selected);
  const thread = route?.thread === "agent" ? undefined : route?.thread;
  const current = s.brief.projects.find((p) => p.key === project);
  const [review, change] = useState<Record<string, string>>({});
  return (
    <section className="aa-options" ref={panel}>
      <h2>Agent work</h2>
      <WorkSummary jobs={s.jobs} project={project} jump={jump} />
      <BrowserChats
        key={"browser" + project}
        accept={accept}
        host={!remote}
        path={path}
        s={s}
        project={project}
        write={write}
      />
      {!remote && <TrackerImport key={workspace} workspace={workspace} s={s} write={write} />}
      {!remote && <CodexImport key={"links" + workspace} s={s} accept={accept} path={path} />}
      <References key={"references" + project} s={s} project={project} host={!remote} write={write} />
      <ChatActivity key={project} s={s} project={project} host={!remote} write={write} />
      {s.config.codex.includes(project) &&
        (s.settings.readCodex ? (
          <CodexSources project={project} path={path} />
        ) : (
          <p>Saved Codex replies are available. Enable local checks in Voice &amp; privacy.</p>
        ))}
      {project && !remote && (
        <details>
          <summary>Project routing ID</summary>
          <code>{project}</code>
          {project.startsWith("name:") && <p>Save this project in the tracker to assign a stable ID.</p>}
        </details>
      )}
      {!remote && current && !project.startsWith("name:") && (
        <CodexSetup project={project} workspace={workspace} name={current.name} />
      )}
      {routes.length ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!route) return;
            void write({
              type: "draft",
              project,
              prompt,
              minutes: thread ? 30 : minutes,
              ...(thread?.startsWith("browser:") ? { browser: thread.slice(8) } : thread ? { thread } : {}),
            })
              .then(() => set(""))
              .catch(() => {});
          }}
        >
          {routes.length > 1 && (
            <label>
              Send to
              <select value={selected} required onChange={(e) => choose(e.target.value)}>
                <option value="">Choose one destination</option>
                {routes.map((d) => (
                  <option key={d.thread} value={d.thread}>
                    {d.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!remote && current && !current.parked && agent && route?.thread === "agent" && (
            <AgentConnection key={JSON.stringify([path, project, current.name, agent])} path={path}
              project={project} name={current.name} agent={agent} minutes={minutes} limit={limit} />
          )}
          <label>
            {route ? "Request for " + route.title : "Request"}
            <textarea value={prompt} onChange={(e) => set(e.target.value)} required maxLength={4000} />
          </label>
          <div className="aa-row">
            {route && !thread && (
              <label>
                Minutes{" "}
                <input
                  type="number"
                  min="1"
                  max="360"
                  required
                  value={minutes || ""}
                  onChange={(e) => limit(+e.target.value)}
                />
              </label>
            )}
            <button disabled={!route || !prompt.trim()}>Create draft</button>
          </div>
        </form>
      ) : (
        <p>
          {project
            ? "No agent has been assigned to this project. Configure a project-bound route before sending work."
            : "Open a project to draft work."}
        </p>
      )}
      {s.jobs
        .filter((j) => !project || j.project === project)
        .slice()
        .reverse()
        .map((j) => {
          const available = j.browser
            ? !!s.browser?.some((l) => l.grant === j.browser?.grant && l.connected && l.write)
            : !j.codex ||
              (s.settings.readCodex &&
                s.config.destinations.some(
                  (d) =>
                    d.project === j.project && d.thread === j.codex?.thread && d.title === j.codex?.title,
                ));
          const action = (action: "approve" | "stop" | "check" | "discard" | "pause" | "resume") =>
            void write({
              type: "work",
              action,
              id: j.id,
              digest: j.digest,
              ...(action === "stop" && j.codex?.queueId ? { queueId: j.codex.queueId } : {}),
            }).catch(() => {});
          return (
            <article key={j.id} data-atlas-review={"job-" + j.id} tabIndex={-1}>
              <b>
                {j.name} → {j.agent}
                {j.browser && " · " + j.browser.title}
                {j.codex && " · " + j.codex.title}
              </b>
              <p role="status">
                {j.browser ? "Browser" : j.codex ? "Desktop" : j.minutes + " min"} ·{" "}
                {j.status.replaceAll("_", " ")}
              </p>
              <Chapter job={j} s={s} jump={jump} />
              {j.browser && (
                <>
                  <a href={chatUrl(j.browser.thread)} target="_blank" rel="noopener noreferrer">
                    Open {j.browser.title} in ChatGPT
                  </a>
                  <code>{j.browser.thread}</code>
                  {j.status === "draft" && (
                    <p>
                      Send this exact prompt once in the signed-in browser. Your account limits and any
                      applicable charges apply. Check the original conversation before approving.
                    </p>
                  )}
                  {activeJob(j) && (
                    <p>
                      {j.events.at(-1)?.split(" · ").slice(1).join(" · ")} Check or stop the actual turn in
                      ChatGPT. Do not resend.
                    </p>
                  )}
                  {j.status === "untracked" && <p>Tracking ended. Check ChatGPT for the actual outcome.</p>}
                  {j.browser.turn && (
                    <details>
                      <summary>Matched message IDs</summary>
                      <p>User turn</p>
                      <code>{j.browser.turn}</code>
                      {j.browser.answer && (
                        <>
                          <p>Answer</p>
                          <code>{j.browser.answer}</code>
                        </>
                      )}
                    </details>
                  )}
                </>
              )}
              {j.codex && (
                <>
                  <a href={"codex://threads/" + j.codex.thread}>Open {j.codex.title} in Codex</a>
                  <code>{j.codex.thread}</code>
                  {j.status === "draft" && (
                    <p>
                      This sends the exact message below to the original chat. Codex may open and run it later
                      using your account. Its approvals and usage limits apply. There is no Atlas time limit.
                    </p>
                  )}
                  {j.status === "untracked" && (
                    <p>Local tracking ended. Check Codex for the actual outcome.</p>
                  )}
                  {!available && (activeJob(j) || j.status === "draft") && (
                    <p>Tracking paused. To reconnect, restore the original chat link and local checks.</p>
                  )}
                  {activeJob(j) && available && (
                    <p>
                      {j.events.at(-1)?.split(" · ").slice(1).join(" · ")}{" "}
                      {j.codex.turn ? "Stop active work in Codex." : "Queued messages can run later."}
                    </p>
                  )}
                </>
              )}
              {j.previous && (
                <small className="aa-instruction">
                  {j.status === "draft" || j.status === "paused"
                    ? "Exact message for approval"
                    : "Checkpoint instruction"}
                </small>
              )}
              <p className="aa-prompt" dir="auto">
                {j.prompt}
              </p>
              {j.status === "draft" && !canAct && <p>Ready to review on your computer.</p>}
              {canAct && j.status === "draft" && (
                <div className="aa-row">
                  <button className="aa-main" disabled={!available} onClick={() => action("approve")}>
                    <Check />
                    {j.codex ? "Approve & queue" : "Approve & send"}
                  </button>
                  <button onClick={() => action("pause")}>Pause draft</button>
                  <button onClick={() => action("discard")}>
                    <X />
                    Discard
                  </button>
                </div>
              )}
              {canAct && j.status === "paused" && (
                <div className="aa-row">
                  <button onClick={() => action("resume")}>Resume draft</button>
                  <button onClick={() => action("discard")}>Discard</button>
                </div>
              )}
              {canAct && activeJob(j) && available && (
                <div className="aa-row">
                  <button onClick={() => action("check")}>
                    <RefreshCw />
                    Verify
                  </button>
                  {j.codex?.queueId && !j.codex.turn && j.status !== "stopping" && (
                    <button onClick={() => action("stop")}>
                      <Square />
                      Remove queued message
                    </button>
                  )}
                  {j.run && (
                    <button onClick={() => action("stop")}>
                      <Square />
                      Stop
                    </button>
                  )}
                </div>
              )}
              {canAct && (j.browser || j.codex) && activeJob(j) && (
                <details>
                  <summary>End local tracking</summary>
                  <p>
                    This only closes the receipt here. Work can still run and incur charges. Check the
                    original chat before starting other work.
                  </p>
                  <button
                    onClick={() =>
                      void write({ type: "untrack", id: j.id, digest: j.digest, acknowledge: true }).catch(
                        () => {},
                      )
                    }
                  >
                    End tracking only
                  </button>
                </details>
              )}
              {j.status === "completed" && !j.review && (
                <p>
                  {j.browser
                    ? "Check the matched ChatGPT reply before marking it verified."
                    : j.codex
                      ? j.output
                        ? "The original chat answered. Review the result before marking it verified."
                        : "The reply was withheld. Review it in Codex."
                      : "Agent reported completion. Check the original result, then record your review."}
                </p>
              )}
              {j.output && (
                <blockquote>
                  {j.agent}
                  {j.browser && " · " + j.browser.title}
                  {j.codex && " · " + j.codex.title} · original result
                  {j.browser?.partial ? " (truncated)" : ""}
                  <p className="aa-prompt">{publicResult(j.output)}</p>
                </blockquote>
              )}
              {j.review && (
                <p>
                  {j.review.outcome === "verified" ? "Verified" : "Follow up"} · {j.review.note}
                </p>
              )}
              <NextCheckpoint s={s} job={j} canAct={canAct} write={write} jump={jump} />
              {canAct && ["completed", "failed", "cancelled"].includes(j.status) && !j.review && (
                <>
                  <label>
                    Review note
                    <textarea
                      maxLength={1000}
                      value={review[j.id] ?? ""}
                      onChange={(e) => change({ ...review, [j.id]: e.target.value })}
                    />
                  </label>
                  <div className="aa-row">
                    {(["verified", "follow_up"] as const)
                      .filter((outcome) => outcome === "follow_up" || j.status === "completed")
                      .map((outcome) => (
                        <button
                          key={outcome}
                          disabled={!review[j.id]?.trim()}
                          onClick={() =>
                            void write({ type: "review", id: j.id, outcome, note: review[j.id] }).catch(
                              () => {},
                            )
                          }
                        >
                          {outcome === "verified" ? "Mark verified" : "Needs follow-up"}
                        </button>
                      ))}
                  </div>
                </>
              )}
              <details>
                <summary>Receipt & activity</summary>
                <code>{j.id}</code>
                {j.codex?.queueId && <code>Queue {j.codex.queueId}</code>}
                {j.codex?.turn && <code>Turn {j.codex.turn}</code>}
                {j.run && (
                  <p>
                    Run {j.run}
                    <br />
                    Session {j.session}
                  </p>
                )}
                {j.events.map((e, i) => (
                  <p key={i}>{e}</p>
                ))}
              </details>
            </article>
          );
        })}
    </section>
  );
}