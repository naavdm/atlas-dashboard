import { useRef, useState } from "react";
import { ChevronDown, FileUp, ExternalLink } from "lucide-react";
import { changedDate, referenceFile, type ReferenceFile } from "./references";
import { chatUrl } from "./browser-types";
import type { Command, Snapshot } from "./contracts";

type Props = { s: Snapshot; project: string; host: boolean; write: (c: Command) => Promise<Snapshot> };
const date = (t: number) => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const listState = {
  matched: "List matched",
  older: "Older or conflicting date",
  expired: "List over a day old",
  missing: "List file missing",
  invalid: "Check file format and privacy",
  account: "Check the tracked example and account",
  mismatch: "No exact link in the list or a conflicting desktop record",
};
export function References({ s, project, host, write }: Props) {
  const [file, load] = useState<ReferenceFile>();
  const [from, group] = useState("");
  const [into, assign] = useState(project);
  const [picks, pick] = useState<string[]>([]);
  const [accountFrom, account] = useState("");
  const [example, identify] = useState("");
  const [links, selectLinks] = useState<string[]>([]);
  const [chosen, choose] = useState<string[]>([]);
  const [busy, wait] = useState(false),
    [error, warn] = useState(""),
    [status, say] = useState("");
  const generation = useRef(0);
  const active = s.brief.projects.filter((p) => !p.parked && !p.key.startsWith("name:"));
  const target = active.find((p) => p.key === into);
  const saved = (s.references ?? []).filter((r) => !project || r.project === project);
  const current = active.find((p) => p.key === project);
  const anchors = (s.chatgpt ?? []).filter((w) => w.state === "changed" || w.state === "baseline");
  const pending = saved.filter((r) => r.attempted);
  const watching = pending.filter((r) => r.list);
  const included = watching.filter((r) => active.some((p) => p.key === r.project));
  const options = pending.filter((r) => !r.list && active.some((p) => p.key === r.project));
  const requested = options
    .filter((r) => links.includes(r.thread))
    .map(({ thread, project }) => ({
      thread,
      project,
      name: active.find((p) => p.key === project)!.name,
    }));
  const changed = saved.filter((r) => changedDate(r) && active.some((p) => p.key === r.project)).length;
  const available = saved.filter((r) => !r.attempted && active.some((p) => p.key === r.project));
  const targets = available
    .filter((r) => chosen.includes(r.thread))
    .map(({ thread, project }) => ({
      thread,
      project,
      name: active.find((p) => p.key === project)!.name,
    }));
  function stop(threads: string[]) {
    void run({ type: "stopMatching", threads }, () => "Automatic matching stopped. Saved links kept.");
  }
  const section = file?.groups.find((g) => g.id === from);
  const eligible =
    section?.chats.filter(
      (c) =>
        !s.chatgpt?.some((w) => w.thread === c.thread) &&
        !s.references?.some((r) => r.thread === c.thread && r.observed >= file!.observed),
    ) ?? [];
  const selected = eligible.filter((r) => picks.includes(r.thread));
  const reset = () => {
    generation.current++;
    load(undefined);
    group("");
    assign(project);
    pick([]);
    warn("");
    say("");
  };
  async function read(f: File) {
    reset();
    const index = generation.current;
    try {
      if (f.size > 131072) throw Error();
      const data = referenceFile.parse(JSON.parse(await f.text()));
      if (index !== generation.current) return;
      load(data);
      if (data.groups.length === 1) group(data.groups[0].id);
    } catch {
      if (index === generation.current)
        warn(
          "Choose a valid Atlas chat list up to 128 KB. Remove extra fields, duplicate entries and sensitive text.",
        );
    }
  }
  async function run(c: Command, message: (state: Snapshot) => string) {
    if (busy) return;
    wait(true);
    say("");
    warn("");
    try {
      const state = await write(c);
      pick([]);
      choose([]);
      account("");
      identify("");
      selectLinks([]);
      say(message(state));
    } catch (e) {
      warn(e instanceof Error ? e.message : "Could not change this link. Check the original references.");
    } finally {
      wait(false);
    }
  }
  if (!host && !saved.length) return null;
  return (
    <details className="aa-activity aa-refs">
      <summary>
        Saved ChatGPT references{saved.length ? " · " + saved.length : ""}
        {changed > 0 && " · " + changed + " to review"}
        <ChevronDown aria-hidden="true" />
      </summary>
      <p>These are dated links. They cannot read replies, send messages or confirm live progress.</p>
      {host && (
        <div className="aa-reference-form">
          {!file ? (
            <>
              <label>
                <FileUp aria-hidden="true" />
                Import a chat list
                <input
                  type="file"
                  accept=".json,application/json"
                  disabled={busy}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void read(f);
                  }}
                />
              </label>
              <small>
                Choose an Atlas reference file. Review one group at a time. Never use a full account export.
              </small>
            </>
          ) : (
            <>
              <small>
                Snapshot · {date(file.observed)} · {file.groups.length}{" "}
                {file.groups.length === 1 ? "group" : "groups"}
              </small>
              <label>
                Source ChatGPT project
                <select
                  value={from}
                  disabled={busy}
                  onChange={(e) => {
                    group(e.target.value);
                    pick([]);
                    warn("");
                    say("");
                  }}
                >
                  <option value="">Choose a source group</option>
                  {file.groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label} · {g.chats.length} · {g.id.slice(-6)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Save to tracker project
                <select
                  value={into}
                  disabled={busy || !!project}
                  onChange={(e) => {
                    assign(e.target.value);
                    pick([]);
                    warn("");
                    say("");
                  }}
                >
                  <option value="">Choose an active project</option>
                  {active.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              {section && target && (
                <>
                  <strong>
                    {section.label} → {target.name}
                  </strong>
                  {eligible.length ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        pick(selected.length === eligible.length ? [] : eligible.map((c) => c.thread))
                      }
                    >
                      {selected.length === eligible.length ? "Clear selection" : "Select eligible chats"}
                    </button>
                  ) : (
                    <p>All listed chats are already tracked or saved with this date or a newer one.</p>
                  )}
                  <div className="aa-reference-list">
                    {eligible.map((c) => (
                      <label key={c.thread}>
                        <input
                          type="checkbox"
                          disabled={busy}
                          checked={picks.includes(c.thread)}
                          onChange={(e) =>
                            pick(
                              e.target.checked ? [...picks, c.thread] : picks.filter((x) => x !== c.thread),
                            )
                          }
                        />
                        <span>
                          {c.title}
                          <small>
                            {date(c.updated)} · {c.thread.slice(-8)}
                          </small>
                        </span>
                      </label>
                    ))}
                  </div>
                  <small>
                    Selected titles, IDs and dates will be saved in this workspace and visible on paired
                    devices. Importing grants no access to ChatGPT.
                    {s.settings.shareReferences ? " Titles and dates can be shared during calls." : ""}
                  </small>
                  <button
                    className="aa-main"
                    type="button"
                    disabled={busy || !selected.length}
                    onClick={() =>
                      void run(
                        {
                          type: "saveReferences",
                          project: target.key,
                          name: target.name,
                          source: section.id,
                          observed: file.observed,
                          chats: selected,
                        },
                        () => selected.length + " saved for " + target.name + ".",
                      )
                    }
                  >
                    Save selected references
                  </button>
                </>
              )}
              {project && !current && <p>Choose an active, saved tracker project first.</p>}
              <button type="button" disabled={busy} onClick={reset}>
                Close file
              </button>
            </>
          )}
        </div>
      )}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
      {host &&
        saved.length > 0 &&
        (current && s.config.catalogue ? (
          <>
            <p>
              Check {saved.length} saved {saved.length === 1 ? "reference" : "references"} for {current.name}{" "}
              against the local desktop library. Matching chats will be checked every two hours while the
              project is active. Others stay here.
              {s.settings.shareChatGPT ? " Sharing for tracked activity is on." : ""}
            </p>
            <button
              disabled={busy}
              onClick={() =>
                void run(
                  {
                    type: "trackReferences",
                    project,
                    name: current.name,
                    threads: saved.map((r) => r.thread),
                  },
                  (state) => {
                    const count =
                      state.chatgpt?.filter((w) => saved.some((r) => r.thread === w.thread)).length ?? 0;
                    return (
                      count +
                      " now tracked in ChatGPT activity. " +
                      (saved.length - count) +
                      " still listed below."
                    );
                  },
                )
              }
            >
              Track matching chats
            </button>
          </>
        ) : (
          <small>
            {!s.config.catalogue
              ? "Set up the desktop activity reader on this computer to check for changes."
              : "Choose a single project for a one-time check, or use automatic matching across projects."}
          </small>
        ))}
      {host && !file && s.config.catalogue && available.length > 0 && (
        <details className="aa-match">
          <summary>Automatic matching</summary>
          <div className="aa-reference-form">
            {anchors.length ? (
              <>
                <p>
                  Check selected links in the desktop library on startup and every two hours. Atlas will track
                  timestamps only when the account, project, chat and title match. No chats are opened.
                </p>
                <label>
                  Use the same ChatGPT account as
                  <select value={accountFrom} disabled={busy} onChange={(e) => account(e.target.value)}>
                    <option value="">Choose a tracked conversation</option>
                    {anchors.map((w) => (
                      <option key={w.thread} value={w.thread}>
                        {active.find((p) => p.key === w.project)?.name} · {w.title} · {w.thread.slice(-8)}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    choose(targets.length === available.length ? [] : available.map((r) => r.thread))
                  }
                >
                  {targets.length === available.length
                    ? "Clear matching selection"
                    : "Select all visible active links"}
                </button>
                <div className="aa-reference-list">
                  {available.map((r) => (
                    <label key={r.thread}>
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={chosen.includes(r.thread)}
                        onChange={(e) =>
                          choose(
                            e.target.checked ? [...chosen, r.thread] : chosen.filter((id) => id !== r.thread),
                          )
                        }
                      />
                      <span>
                        {r.title}
                        <small>
                          {active.find((p) => p.key === r.project)?.name} · {r.thread.slice(-8)}
                        </small>
                      </span>
                    </label>
                  ))}
                </div>
                <small>
                  Only these links will be checked. Matching keeps the chosen account even if you stop
                  tracking the example conversation. Pause a project to skip its checks.
                  {s.settings.shareChatGPT ? " Sharing for newly tracked activity is on." : ""}
                </small>
                <button
                  type="button"
                  className="aa-main"
                  disabled={busy || !targets.length || !anchors.some((w) => w.thread === accountFrom)}
                  onClick={() =>
                    void run({ type: "watchReferences", accountFrom, targets }, (state) => {
                      const count = targets.filter((t) =>
                        state.chatgpt?.some((w) => w.thread === t.thread),
                      ).length;
                      return (
                        count + " now tracked. " + (targets.length - count) + " waiting for a desktop match."
                      );
                    })
                  }
                >
                  Start automatic matching · {targets.length}
                </button>
              </>
            ) : (
              <p>
                First track one confirmed conversation from the desired ChatGPT account. Choose its project
                and use Track matching chats or open ChatGPT activity.
              </p>
            )}
          </div>
        </details>
      )}
      {host && !file && pending.length > 0 && s.config.catalogue && (
        <details className="aa-match aa-list-refresh">
          <summary>Private list updates{watching.length ? " · " + watching.length : ""}</summary>
          <div className="aa-reference-form">
            <p>
              For chats missing from the desktop library, Atlas can check a trusted project list every two
              hours. Someone or another tool must supply fresh lists. Atlas never signs in or opens chats for
              this.
            </p>
            {included.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run({ type: "checkList", threads: included.map((r) => r.thread) }, (state) => {
                    const found =
                      state.references?.filter(
                        (r) => r.list?.state === "matched" && included.some((w) => w.thread === r.thread),
                      ).length ?? 0;
                    return found + " of " + included.length + " matched the list. Check each date below.";
                  })
                }
              >
                Check list now
              </button>
            )}
            {watching.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(
                    { type: "stopList", threads: watching.map((r) => r.thread) },
                    () => "List updates stopped. Desktop matching continues.",
                  )
                }
              >
                Stop list updates · {watching.length}
              </button>
            )}
            {options.length > 0 && anchors.length > 0 && (
              <>
                <small>
                  Put assistant-chat-list.json in the private workspace folder. Include a tracked example from
                  the same account. Use only a list you trust from the last day.
                </small>
                <label>
                  Tracked example in the list
                  <select value={example} disabled={busy} onChange={(e) => identify(e.target.value)}>
                    <option value="">Choose a conversation</option>
                    {anchors.map((w) => (
                      <option key={w.thread} value={w.thread}>
                        {active.find((p) => p.key === w.project)?.name} · {w.title} · {w.thread.slice(-8)}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    selectLinks(requested.length === options.length ? [] : options.map((r) => r.thread))
                  }
                >
                  {requested.length === options.length ? "Clear list selection" : "Select all waiting links"}
                </button>
                <div className="aa-reference-list">
                  {options.map((r) => (
                    <label key={r.thread}>
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={links.includes(r.thread)}
                        onChange={(e) =>
                          selectLinks(
                            e.target.checked ? [...links, r.thread] : links.filter((id) => id !== r.thread),
                          )
                        }
                      />
                      <span>
                        {r.title}
                        <small>
                          {active.find((p) => p.key === r.project)?.name} · {r.thread.slice(-8)}
                        </small>
                      </span>
                    </label>
                  ))}
                </div>
                <small>
                  Only these dates can change. Removing the example ends list checks for its links.
                  {s.settings.shareReferences ? " Voice can use these dates." : ""}
                </small>
                <button
                  className="aa-main"
                  type="button"
                  disabled={busy || !requested.length || !anchors.some((w) => w.thread === example)}
                  onClick={() =>
                    void run(
                      { type: "watchList", accountFrom: example, targets: requested },
                      () =>
                        "List updates enabled for " +
                        requested.length +
                        ". Only imported dates were checked.",
                    )
                  }
                >
                  Enable list updates · {requested.length}
                </button>
              </>
            )}
            {options.length > 0 && !anchors.length && (
              <p>First track a current conversation from this account.</p>
            )}
          </div>
        </details>
      )}
      {host && pending.length > 1 && (
        <button type="button" disabled={busy} onClick={() => stop(pending.map((r) => r.thread))}>
          Stop matching for {pending.length} waiting links
        </button>
      )}
      {[...saved]
        .sort((a, b) => Number(changedDate(b)) - Number(changedDate(a)))
        .map((r) => (
          <article key={r.thread} data-atlas-review={"reference-" + r.thread} tabIndex={-1}>
            <strong>
              {!project &&
                (s.brief.projects.find((p) => p.key === r.project)?.name ?? "Previous project") + " · "}
              {r.title}
            </strong>
            <small>
              Chat updated {date(r.updated)} · Snapshot {date(r.observed)}
            </small>
            {changedDate(r) && (
              <small className="aa-waiting">Newer date in an imported list · Reply unverified</small>
            )}
            {r.list && s.config.catalogue && active.some((p) => p.key === r.project) && (
              <small>
                {listState[r.list.state]} · Checked {date(r.list.checked)}
                {r.list.state === "matched" && Date.now() - r.observed > 86400000
                  ? " · Snapshot over a day old"
                  : ""}
              </small>
            )}
            {!!r.attempted && (
              <small className="aa-waiting">
                {!s.config.catalogue
                  ? "Desktop reader disabled"
                  : !active.some((p) => p.key === r.project)
                    ? "Matching paused"
                    : "Waiting for a desktop match"}{" "}
                · Last attempt {date(r.attempted)}
              </small>
            )}
            <div className="aa-row">
              <a href={chatUrl(r.thread)} target="_blank" rel="noopener noreferrer">
                Open saved link
                <ExternalLink aria-hidden="true" />
              </a>
              {host && changedDate(r) && active.some((p) => p.key === r.project) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      { type: "reviewReference", thread: r.thread, updated: r.updated },
                      () => "Imported date reviewed.",
                    )
                  }
                >
                  Mark date reviewed
                </button>
              )}
            </div>
            {host && (
              <details className="aa-link-controls">
                <summary>Manage link</summary>
                <div className="aa-row">
                  {r.list && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          { type: "stopList", threads: [r.thread] },
                          () => "List updates stopped. Desktop matching continues.",
                        )
                      }
                    >
                      Stop list updates
                    </button>
                  )}
                  {!!r.attempted && (
                    <button type="button" disabled={busy} onClick={() => stop([r.thread])}>
                      Stop matching
                    </button>
                  )}
                  {host && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(
                          { type: "dropReference", thread: r.thread },
                          () => "Reference removed. Original chat unchanged.",
                        )
                      }
                    >
                      Remove reference
                    </button>
                  )}
                </div>
              </details>
            )}
          </article>
        ))}
    </details>
  );
}
