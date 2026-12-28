import { useState } from "react";
import type { Command, Snapshot } from "./contracts";

export function ChatActivity({
  s,
  project,
  host,
  write,
}: {
  s: Snapshot;
  project: string;
  host: boolean;
  write: (c: Command) => Promise<Snapshot>;
}) {
  const [url, setUrl] = useState(""),
    [title, setTitle] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const current = s.brief.projects.find((p) => p.key === project);
  const watches = (s.chatgpt ?? []).filter((w) => !project || w.project === project);
  const active = watches.filter(
    (w) => w.state === "changed" || w.state === "baseline" || w.state === "unknown",
  );
  const pending = watches.filter((w) => w.state === "changed");
  const canLink = host && s.config.catalogue && current && !current.parked && !project.startsWith("name:");
  if (!watches.length && !canLink) return null;
  async function update(command: Command) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await write(command);
      if (command.type === "linkChat") {
        setTitle("");
        setUrl("");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Refresh and check this link.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="aa-activity">
      <summary>ChatGPT activity{pending.length ? " · " + pending.length + " to review" : ""}</summary>
      <p>
        These are timestamps from the host’s desktop library. It can lag behind ChatGPT. Open the original
        conversation to read the messages.
      </p>
      {host && active.length > 0 && project && (
        <button disabled={busy} onClick={() => void update({ type: "checkChats", project })}>
          Check for changes
        </button>
      )}
      {watches.map((w) => (
        <article key={w.thread} data-atlas-review={"chat-" + w.thread} tabIndex={-1}>
          <strong>
            {!project &&
              (s.brief.projects.find((p) => p.key === w.project)?.name ?? "Previous project") + " · "}
            {w.title}
          </strong>
          <p>
            {w.state === "changed"
              ? "Updated since review"
              : w.state === "baseline"
                ? "No newer timestamp"
                : w.state === "paused"
                  ? "Tracking paused"
                  : w.state === "disabled"
                    ? "Reader disabled"
                    : "Unverified · Check the original account, title and project."}
            {w.updated && (
              <>
                <br />
                Last local update · {new Date(w.updated).toLocaleString()}
              </>
            )}
          </p>
          <small>Checked {new Date(w.checked).toLocaleString()}</small>
          <div className="aa-row">
            {w.updated && (
              <a href={"https://chatgpt.com/c/" + w.thread} target="_blank" rel="noopener noreferrer">
                Open original chat
              </a>
            )}
            {host && w.state === "changed" && w.updated && (
              <button
                disabled={busy}
                onClick={() => void update({ type: "reviewChat", thread: w.thread, updated: w.updated! })}
              >
                Mark reviewed
              </button>
            )}
            {host && (
              <button disabled={busy} onClick={() => void update({ type: "unlinkChat", thread: w.thread })}>
                Stop tracking
              </button>
            )}
          </div>
        </article>
      ))}
      {canLink && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const match =
              /^https:\/\/chatgpt\.com\/(?:g\/[a-zA-Z0-9_-]+\/)?c\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/?$/.exec(
                url.trim(),
              );
            if (!match) {
              setError(
                "Paste the original chatgpt.com conversation address without extra parameters. Shared links cannot be tracked.",
              );
              return;
            }
            void update({ type: "linkChat", project, thread: match[1], title: title.trim() });
          }}
        >
          <h3>Track a chat for {current.name}</h3>
          <p>
            Use your signed-in desktop library. Only the exact conversation you choose is checked, every two
            hours while its project is active. No messages are opened or sent.
          </p>
          <label>
            ChatGPT conversation address
            <input
              value={url}
              type="url"
              required
              autoComplete="off"
              maxLength={500}
              placeholder="https://chatgpt.com/c/…"
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
          <label>
            Exact ChatGPT title
            <input
              value={title}
              required
              autoComplete="off"
              maxLength={180}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <button disabled={busy || !url.trim() || !title.trim()}>Track this chat</button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
