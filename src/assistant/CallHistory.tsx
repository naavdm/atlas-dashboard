import { useEffect, useState } from "react";
import { AudioLines, ChevronDown, Images, PhoneForwarded } from "lucide-react";
import type { Frame, Snapshot } from "./contracts";
import type { CallPage, Continuation, SavedCall } from "./conversations";
import { workspaceRequest } from "./device-client";
export type CallSelection = Continuation & { project: string; at: number };
type Props = {
  path: string;
  project: string;
  s: Snapshot;
  allow: boolean;
  prepare: (choice: CallSelection) => void;
  view: (project: string, frame: Frame) => void;
  source: (id: string) => void;
};
export function callDate(at: number) {
  return new Date(at).toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
function Calls({ path, project, s, allow, prepare, source, view, imported }: Props & { imported: boolean }) {
  const [before, older] = useState<string>();
  const [data, set] = useState<{ key: string; page?: CallPage }>();
  const [tick, retry] = useState(0);
  const key = JSON.stringify([path, project, before, s.revision, tick, imported]);
  useEffect(() => {
    let active = true;
    void workspaceRequest<CallPage>(path + "/history/calls", "POST", { project, before, imported }).then(
      (page) => {
        if (active) set({ key, page });
      },
      () => {
        if (active) set({ key });
      },
    );
    return () => {
      active = false;
    };
  }, [key, path, project, before]);
  if (data?.key !== key) return <p role="status">Finding saved calls…</p>;
  const page = data.page;
  if (!page)
    return (
      <p role="alert">
        Couldn’t load that page.{" "}
        <button
          onClick={() => {
            older(undefined);
            retry((n) => n + 1);
          }}
        >
          Reload saved calls
        </button>
      </p>
    );
  const available = allow && s.settings.voice && s.config.voice && s.settings.share && s.settings.shareMemory;
  const canResume = available && !s.call && s.revision === page.revision;
  const card = (item: SavedCall) => {
    const p = s.brief.projects.find((p) => p.key === item.project);
    const name = item.project ? (p?.name ?? "Previous project") : "No project";
    const subject =
      item.decision ??
      item.words.filter((w) => w.role === "user").sort((a, b) => b.text.length - a.text.length)[0]?.text ??
      item.words.at(-1)!.text;
    const picture = item.visual;
    return (
      <details key={item.anchor} className="aa-call-card">
        <summary>
          <div>
            <small>
              {item.imported && "Imported · "}
              {name} · {callDate(item.at)}
            </small>
            <strong>{subject}</strong>
          </div>
          <ChevronDown />
        </summary>
        {item.imported && (
          <p>
            Kept {item.count} of {item.imported.available} source entries.{" "}
            {item.imported.coverage !== "saved_from_start" && "The source was already partial."} Showing{" "}
            {item.words.length} excerpts. Previous approvals do not transfer.
          </p>
        )}
        {!item.imported && (
          <p>
            {item.partial ? "Excerpts from" : "Showing"} {item.count} saved{" "}
            {item.count === 1 ? "entry" : "entries"} · Transcript may be incomplete.
          </p>
        )}
        <ol>
          {item.words.map((w, i) => (
            <li key={i}>
              <b>{w.role === "user" ? "You" : "Atlas"}</b> {w.text}
            </li>
          ))}
        </ol>
        {item.decision && (
          <p>
            <b>Saved decision</b> · {item.decision}
          </p>
        )}
        <div className="aa-row">
          <button onClick={() => source(item.anchor)}>Show in history</button>
          {p && picture?.frame && (
            <button onClick={() => view(item.project, picture.frame!)}>
              <Images /> {picture.text}
            </button>
          )}
        </div>
        {canResume && (!item.project || p) && (
          <div className="aa-next-call">
            <p>
              Include the speech excerpts above with your usual shared context once. Pictures stay private.
              You start the call yourself.
            </p>
            <button
              onClick={() =>
                prepare({ anchor: item.anchor, revision: page.revision, at: item.at, project: item.project })
              }
            >
              <PhoneForwarded />
              Use for next call
            </button>
          </div>
        )}
      </details>
    );
  };
  return (
    <>
      {page.items.length ? (
        <>
          <p>One entry per project. Times show the last saved words.</p>
          {!available && (
            <p>
              Review locally. Continuing by voice requires live calls, context sharing and voice history
              access on this device.
            </p>
          )}
          {page.items.map(card)}
        </>
      ) : (
        <p>
          {imported
            ? "No imported calls here. Choose a project and import a private Atlas call on the host."
            : "No saved speech here. Check your project selection or enable private transcripts for future calls."}
        </p>
      )}
      <div className="aa-row">
        {before && <button onClick={() => older(undefined)}>Latest calls</button>}
        {page.before && <button onClick={() => older(page.before)}>Earlier calls</button>}
      </div>
    </>
  );
}
export function CallHistory(props: Props) {
  const [open, toggle] = useState(false);
  const [imported, mode] = useState(false);
  return (
    <details className="aa-calls" onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>
        <AudioLines /> Saved calls <ChevronDown />
      </summary>
      {open && (
        <>
          <div className="aa-row">
            <button aria-pressed={!imported} onClick={() => mode(false)}>
              Recorded here
            </button>
            <button aria-pressed={imported} onClick={() => mode(true)}>
              Imported calls
            </button>
          </div>
          <Calls key={JSON.stringify([props.project, imported])} {...props} imported={imported} />
        </>
      )}
    </details>
  );
}
