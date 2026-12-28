import { memo, useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Check, ChevronRight, Ellipsis, X } from "lucide-react";
import { activeJob, type Command, type Job, type Snapshot } from "./contracts";
import { chatUrl } from "./browser-types";

// Draw the local Dashboard mark over two nested, luminous filament loops.
// Only the wrappers move. Changes in the journal needn't reconstruct the artwork.
export const AtlasMark = memo(function AtlasMark() {
  const id = useId();
  return (
    <div className="aa-mark" aria-hidden="true">
      <svg viewBox="-160 -160 320 320" fill="none">
        <defs>
          <linearGradient id={id} x1="0%" y1="0%" x2="95%" y2="94%">
            <stop stopColor="#15a4eb" />
            <stop offset=".31" stopColor="#b6ffff" />
            <stop offset=".54" stopColor="#269eea" />
            <stop offset=".8" stopColor="#68eeff" />
            <stop offset="1" stopColor="#1760ca" />
          </linearGradient>
        </defs>
        {[0, 1].map((layer) => (
          <g key={layer} stroke={"url(#" + id + ")"} className="aa-filaments">
            {Array.from({ length: 28 }, (_, i) => {
              const a = (Math.PI * i) / 27;
              return (
                <ellipse
                  key={i}
                  rx={115 + 16 * Math.sin(a)}
                  ry={88 + 24 * Math.cos(a)}
                  transform={"rotate(" + (layer * 95 - 32 + i * 2.9) + ")"}
                  strokeWidth={i % 9 === 0 ? 1.3 : 0.68}
                  opacity={i % 9 === 0 ? 0.85 : 0.32}
                />
              );
            })}
          </g>
        ))}
        <path
          d="M-39 30 0 -39 39 30"
          stroke={"url(#" + id + ")"}
          strokeWidth="8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cy="9" r="6.5" fill="#eaffff" />
      </svg>
    </div>
  );
});

type Review = { id: string; digest: string };
export function CallStage({
  s,
  voice,
  visual,
  details,
  close,
  back,
  button,
  write,
  canAct,
  work,
}: {
  s: Snapshot;
  voice: string;
  visual: boolean;
  details: () => void;
  close: () => void;
  back: () => void;
  button: React.ReactNode;
  write: (c: Command) => Promise<Snapshot>;
  canAct: boolean;
  work: (job: Job) => void;
}) {
  const [picked, pick] = useState<Review>();
  const [pending, busy] = useState(false);
  const review = useRef<HTMLDialogElement>(null);
  const eligible = s.jobs.filter((j) => j.codex || j.browser).reverse();
  const draft = eligible.find((j) => j.status === "draft");
  const latest =
    draft ??
    eligible.find(
      (j) =>
        activeJob(j) ||
        (["blocked", "failed", "completed"].includes(j.status) && !j.review && j.at >= s.brief.at - 3600000),
    );
  // A later tool event, even a new draft in the same project, cannot switch
  // the prompt under the owner's finger.
  const item =
    picked && eligible.find((j) => j.id === picked.id && j.digest === picked.digest && j.status === "draft");
  const link = item?.browser ?? item?.codex;
  const connected =
    item &&
    s.brief.projects.some((p) => p.key === item.project && p.name === item.name && !p.parked) &&
    (item.browser
      ? s.browser?.some(
          (b) =>
            b.grant === item.browser?.grant &&
            b.thread === item.browser.thread &&
            b.title === item.browser.title &&
            b.project === item.project &&
            b.connected &&
            b.write &&
            b.state === "idle",
        )
      : s.settings.readCodex &&
        s.config.destinations.some(
          (d) =>
            d.project === item.project && d.thread === item.codex?.thread && d.title === item.codex.title,
        ));
  const blocked = item && s.jobs.some((j) => j.project === item.project && activeJob(j));
  const lock = useRef(false);
  useLayoutEffect(() => {
    const d = review.current;
    if (item && d && !d.open) d.showModal();
    if (!item && picked) {
      d?.close();
      pick(undefined);
    }
  }, [item, picked]);
  async function act(action: "approve" | "discard") {
    if (!item || !canAct || lock.current || (action === "approve" && (!connected || blocked))) return;
    lock.current = true;
    busy(true);
    try {
      await write({ type: "work", action, id: item.id, digest: item.digest });
    } catch {
      review.current?.close();
    } finally {
      // parent shows the error and refreshes the receipt
      lock.current = false;
      busy(false);
    }
  }
  return (
    <>
      <div className="aa-stage-bar">
        {visual && (
          <button aria-label="Back to conversation" onClick={back}>
            <ArrowLeft />
          </button>
        )}
        <button aria-label="More details" onClick={details}>
          <Ellipsis /> More
        </button>
        <button aria-label="Close assistant" onClick={close}>
          <X />
        </button>
      </div>
      {!visual && (
        <div className="aa-stage-art" data-speaking={voice === "Speaking"}>
          <AtlasMark />
        </div>
      )}
      <div className="aa-stage-controls">
        {voice && <span role="status">{voice}</span>}
        {latest && (
          <button
            className="aa-ticket"
            onClick={() => {
              if (latest.status === "draft" && canAct) pick({ id: latest.id, digest: latest.digest });
              else work(latest);
            }}
          >
            <span>
              {latest.status === "draft"
                ? "Review prompt"
                : latest.status === "completed"
                  ? "Reply ready"
                  : latest.status.replaceAll("_", " ")}{" "}
              · {latest.agent} · {latest.browser?.title ?? latest.codex?.title}
            </span>
            <ChevronRight />
          </button>
        )}
        {button}
      </div>
      <dialog ref={review} className="aa-approval" aria-label="Review prompt" onClose={() => pick(undefined)}>
        {item && link && (
          <>
            <div className="aa-row">
              <strong>Review prompt</strong>
              <button aria-label="Close review" onClick={() => review.current?.close()}>
                <X />
              </button>
            </div>
            <p>
              {item.name} · {item.agent}
            </p>
            <a
              href={item.browser ? chatUrl(link.thread) : "codex://threads/" + link.thread}
              target="_blank"
              rel="noopener noreferrer"
            >
              {link.title}
              <ArrowUpRight />
            </a>
            <code>{link.thread}</code>
            <div className="aa-exact" tabIndex={0} dir="auto">
              {item.prompt}
            </div>
            <small>
              {!connected
                ? "Reconnect this exact chat in Agent work."
                : blocked
                  ? "Check the previous receipt for this project first."
                  : item.browser
                    ? "Send once in the signed-in browser. Your account limits and charges apply."
                    : "Codex may run this later with its usual approvals and costs. No Atlas time limit."}
            </small>
            <div className="aa-row">
              <button disabled={pending} onClick={() => void act("discard")}>
                Discard
              </button>
              <button
                className="aa-main"
                disabled={pending || !connected || blocked}
                onClick={() => void act("approve")}
              >
                <Check />
                {item.codex ? "Approve & queue" : "Approve & send"}
              </button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
