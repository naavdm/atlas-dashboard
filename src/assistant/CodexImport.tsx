import { useRef, useState } from "react";
import type { Snapshot } from "./contracts";
import { workspaceRequest } from "./device-client";
import { fits, matchSelection, type LinkReview, type Selection } from "./codex-selection";

type Props = { s: Snapshot; path: string; accept: (s: Snapshot) => unknown };
export function CodexImport({ s, path, accept }: Props) {
  const info = s.config.setup?.codexLinks;
  const version = useRef(0);
  const file = useRef<HTMLInputElement>(null);
  const [busy, wait] = useState(false);
  const [list, setList] = useState<ReturnType<typeof matchSelection>>();
  const [selected, select] = useState<string[]>([]);
  const [review, setReview] = useState<LinkReview>();
  const [removing, remove] = useState(false);
  const [note, message] = useState("");
  const [error, warn] = useState("");
  if (!info) return null;
  const blocked = s.call || s.settings.readCodex || s.settings.shareCodex;
  const chosen = (list?.entries ?? []).filter((l) => selected.includes(l.thread));
  const grouped = new Map<string, Selection[]>();
  for (const entry of list?.entries ?? []) {
    const group = grouped.get(entry.name) ?? [];
    group.push(entry);
    grouped.set(entry.name, group);
  }
  function reset() {
    version.current++;
    setList(undefined);
    select([]);
    setReview(undefined);
    remove(false);
    message("");
    warn("");
    wait(false);
    if (file.current) file.current.value = "";
  }
  async function load(input?: File) {
    reset();
    if (!input) return;
    const n = version.current;
    wait(true);
    try {
      if (!input.size || input.size > 1024 * 1024) throw Error();
      const links = matchSelection(JSON.parse(await input.text()), s.brief.projects);
      if (version.current === n) setList(links);
    } catch {
      if (version.current === n) warn("Choose a version 1 Atlas read targets file up to 1 MB.");
    } finally {
      if (version.current === n) wait(false);
    }
  }
  function pick(links: Selection[], add: boolean) {
    setReview(undefined);
    remove(false);
    warn("");
    message("");
    const ids = links.map((l) => l.thread);
    select(add ? [...new Set([...selected, ...ids])] : selected.filter((id) => !ids.includes(id)));
  }
  async function send(type: "verify" | "save" | "remove") {
    if (busy || blocked) return;
    const n = version.current;
    wait(true);
    warn("");
    message("");
    try {
      const url = path + "/codex/links";
      if (type === "verify") {
        const result = await workspaceRequest<LinkReview>(url, "POST", {
          type,
          revision: s.revision,
          links: chosen,
        });
        if (n === version.current) setReview(result);
      } else {
        await workspaceRequest(
          url,
          "POST",
          type === "remove"
            ? { type, revision: s.revision, ticket: info?.remove }
            : { type, ticket: review?.ticket },
        );
        accept(await workspaceRequest<Snapshot>(path));
        if (n === version.current) {
          reset();
          message(
            type === "remove"
              ? "Imported links removed. Manual links are unchanged."
              : "Read-only links saved. To check replies, enable local checks in Voice & privacy. Sharing stays off.",
          );
        }
      }
    } catch (e) {
      if (n === version.current) {
        setReview(undefined);
        remove(false);
        warn(
          type === "verify" && e instanceof Error
            ? e.message
            : "Couldn’t confirm the change. Refresh and check your saved count before trying again.",
        );
      }
    } finally {
      if (n === version.current) wait(false);
    }
  }
  return (
    <details
      className="aa-import aa-batch"
      onToggle={(e) => {
        if (!e.currentTarget.open) reset();
      }}
    >
      <summary>Connect saved Codex chats</summary>
      {info.mode === "conflict" ? (
        <p>
          Imported links are unavailable. Check the host’s private link file, workspace and manual links
          before restarting. No imported chats were connected.
        </p>
      ) : (
        <>
          <p>{info.count} imported · Read only</p>
          {info.mode === "closed" ? (
            <p>
              With this workspace open, stop the launcher and run <code>./atlas --codex-links</code> on this
              computer to add or remove links.
            </p>
          ) : blocked ? (
            <p>
              End the call and turn off local Codex checks and sharing in Voice &amp; privacy before changing
              links.
            </p>
          ) : (
            <>
              {!list && (
                <>
                  {" "}
                  <p>
                    Choose your previous read targets file. Atlas checks only the chats you select, using
                    their titles, folders and IDs. No messages are read or sent during setup.
                  </p>
                  <label>
                    Previous Atlas chat list
                    <input
                      type="file"
                      accept=".json,application/json"
                      ref={file}
                      disabled={busy}
                      onChange={(e) => void load(e.target.files?.[0])}
                    />
                  </label>
                </>
              )}
              {list && (
                <>
                  <p>
                    {list.entries.length} available · {list.skipped} skipped. Only unique local chats matching
                    an active project appear. Verifying checks names and folders only.
                  </p>
                  {[...grouped].map(([name, links]) => (
                    <fieldset key={name} disabled={busy}>
                      <legend>{name}</legend>
                      {links.length > 1 && (
                        <label className="aa-toggle">
                          <input
                            type="checkbox"
                            checked={links.every((l) => selected.includes(l.thread))}
                            onChange={(e) => pick(links, e.target.checked)}
                          />
                          Select all {links.length} chats for {name}
                        </label>
                      )}
                      {links.map((l) => (
                        <div key={l.thread}>
                          <label className="aa-toggle">
                            <input
                              type="checkbox"
                              checked={selected.includes(l.thread)}
                              onChange={(e) => pick([l], e.target.checked)}
                            />
                            <span>
                              {l.title}
                              {review && selected.includes(l.thread) && (
                                <strong className={review.matched.includes(l.thread) ? "aa-matched" : ""}>
                                  {review.matched.includes(l.thread) ? "Verified" : "Skipped"}
                                </strong>
                              )}
                            </span>
                          </label>
                          <details>
                            <summary>Folder and ID · {l.thread.slice(-6)}</summary>
                            <bdi>{l.cwd}</bdi>
                            <br />
                            <bdi>{l.thread}</bdi>
                          </details>
                        </div>
                      ))}
                    </fieldset>
                  ))}
                  {!fits(chosen) && (
                    <p>Choose up to 12 per project and 64 total, including existing links.</p>
                  )}
                  {!review?.ticket && list.entries.length > 0 && (
                    <button
                      disabled={busy || !chosen.length || !fits(chosen)}
                      onClick={() => void send("verify")}
                    >
                      Verify selected ({chosen.length})
                    </button>
                  )}
                  {review && (
                    <p role="status">
                      {review.matched.length} verified · {review.already} already linked ·{" "}
                      {chosen.length - review.already - review.matched.length} did not match the desktop index
                    </p>
                  )}
                  {review?.ticket && (
                    <button disabled={busy} onClick={() => void send("save")}>
                      Save {review.matched.length} read-only {review.matched.length === 1 ? "link" : "links"}
                    </button>
                  )}
                  <button disabled={busy} onClick={reset}>
                    Clear selection
                  </button>
                </>
              )}
              {info.remove &&
                !list &&
                (removing ? (
                  <>
                    <p>
                      Remove all {info.count} imported links from this workspace? Original chats and manually
                      configured links will stay.
                    </p>
                    <button disabled={busy} onClick={() => void send("remove")}>
                      Confirm removal
                    </button>
                    <button disabled={busy} onClick={() => remove(false)}>
                      Cancel removal
                    </button>
                  </>
                ) : (
                  <button disabled={busy} onClick={() => remove(true)}>
                    Remove imported links
                  </button>
                ))}
            </>
          )}
        </>
      )}
      {busy && <p role="status">Checking…</p>}
      {note && <p role="status">{note}</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
