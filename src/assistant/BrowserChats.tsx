import { useEffect, useState } from "react";
import { chatUrl, type Offer } from "./browser-types";
import { workspaceRequest } from "./device-client";
import type { Command, Snapshot } from "./contracts";

export function BrowserChats({
  s,
  project,
  host,
  write,
  path,
  accept,
}: {
  s: Snapshot;
  project: string;
  host: boolean;
  path: string;
  write: (c: Command) => Promise<Snapshot>;
  accept: (s: Snapshot) => unknown;
}) {
  const [offers, set] = useState<Offer[]>([]),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  const current = s.brief.projects.find((p) => p.key === project);
  const links = (s.browser ?? []).filter((l) => !project || l.project === project);
  const canAdd = host && current && !current.parked && !project.startsWith("name:") && s.config.bridge;
  async function run(op: () => Promise<unknown>) {
    if (busy) return;
    warn("");
    wait(true);
    try {
      await op();
    } catch (e) {
      warn(e instanceof Error ? e.message : "Refresh to check the connection.");
    } finally {
      wait(false);
    }
  }
  const search = () =>
    run(async () => {
      const r = await workspaceRequest<{ offers: Offer[] }>(path + "/browser");
      set(r.offers);
      if (!r.offers.length)
        warn("No offers. Open your selected chat and use the Atlas extension on the host computer.");
    });
  const attach = (offer: Offer, allow: boolean) =>
    run(async () => {
      await write({ type: "attachBrowser", project, offer, write: allow });
      set((all) => all.filter((t) => t.grant !== offer.grant));
    });
  useEffect(() => {
    set([]);
    warn("");
  }, [project]);
  if (!links.length && !canAdd) return null;
  return (
    <details className="aa-activity">
      <summary>Browser chats{links.length ? " · " + links.length : ""}</summary>
      <p>
        These are visible ChatGPT replies from your paired browser. A read may open the exact conversation in
        a background tab.
      </p>
      {links.map((l) => (
        <article key={l.grant}>
          <strong>{l.title}</strong>
          <a href={chatUrl(l.thread)} target="_blank" rel="noopener noreferrer">
            Open original in ChatGPT
          </a>
          <small>
            {l.connected ? "Connected" : "Check connection"} · {l.write ? "Approval per prompt" : "Read only"}{" "}
            · {l.thread.slice(-8)}
          </small>
          {l.checked && <small>Checked {new Date(l.checked).toLocaleString()}</small>}
          {l.output ? (
            <blockquote>
              ChatGPT · saved reply{l.truncated ? " · truncated" : ""}
              <p className="aa-prompt">{l.output}</p>
            </blockquote>
          ) : (
            <p>
              {l.state === "generating"
                ? "ChatGPT is responding."
                : l.state === "withheld"
                  ? "Reply withheld by the privacy filter. Check the original."
                  : l.state === "unavailable"
                    ? "Couldn’t verify this page. Check the signed-in browser, title and open tabs."
                    : "No confirmed reply yet."}
            </p>
          )}
          <div className="aa-row">
            {s.config.bridge && (
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () =>
                    accept(
                      await workspaceRequest<Snapshot>(
                        path + "/browser/read",
                        "POST",
                        { grant: l.grant },
                        21500,
                      ),
                    ),
                  )
                }
              >
                Read latest reply
              </button>
            )}
            {host && (
              <details>
                <summary>Unlink</summary>
                <p>
                  Removes the saved preview and stops local observation. Sent work and receipts remain. Remove
                  the extension grant too.
                </p>
                <button
                  disabled={busy}
                  onClick={() => void run(() => write({ type: "detachBrowser", grant: l.grant }))}
                >
                  Unlink browser chat
                </button>
              </details>
            )}
          </div>
        </article>
      ))}
      {canAdd && (
        <>
          <p>
            Offer a chat with the extension. Linking stores the latest visible reply in your private assistant
            history, including on paired devices.
          </p>
          <button disabled={busy} onClick={search}>
            Find offered chats
          </button>
          {offers
            .filter((o) => !s.browser?.some((l) => l.thread === o.thread))
            .map((o) => (
              <article key={o.grant}>
                <strong>{o.title}</strong>
                <code>{o.thread}</code>
                <p>Link to {current.name}</p>
                <div className="aa-row">
                  <button disabled={busy} onClick={() => void attach(o, false)}>
                    Link for reading
                  </button>
                  {o.write && (
                    <button disabled={busy} onClick={() => void attach(o, true)}>
                      Link with approved prompts
                    </button>
                  )}
                </div>
              </article>
            ))}
        </>
      )}
      {busy && <p role="status">Checking the browser…</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
