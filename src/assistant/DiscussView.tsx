import { useEffect, useRef, useState, type RefObject } from "react";
import { MessagesSquare } from "lucide-react";
import { prepareView, type LiveDiscussion, type LiveView } from "./live-views";
import type { Frame, Visual } from "./contracts";

export function DiscussView({
  name,
  frame,
  items,
  gallery,
  discuss,
}: {
  name: string;
  frame: Frame;
  items: Visual[];
  gallery: RefObject<HTMLDivElement | null>;
  discuss: LiveDiscussion;
}) {
  const [expanded, enlarge] = useState(false);
  const [preview, set] = useState<LiveView>(),
    [question, ask] = useState(""),
    [note, say] = useState(""),
    [busy, wait] = useState(false);
  const ref = useRef<HTMLDialogElement>(null),
    button = useRef<HTMLButtonElement>(null),
    pending = useRef(false);
  useEffect(() => {
    if (!preview) return;
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector("h2")?.focus({ preventScroll: true });
    dialog.scrollTop = 0;
    return () => dialog.close();
  }, [preview]);
  const close = () => {
    ref.current?.close();
    enlarge(false);
    set(undefined);
    ask("");
    requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
  };
  const open = () => {
    say("");
    try {
      set(prepareView(name, frame, items, gallery.current!));
    } catch (e) {
      say(e instanceof Error ? e.message : "Cannot prepare this view.");
    }
  };
  return (
    <div className="aa-discuss">
      <button ref={button} disabled={busy} onClick={open}>
        <MessagesSquare />
        Discuss in call
      </button>
      {note && <small role="status">{note}</small>}
      {preview && (
        <dialog
          className="aa-preview"
          ref={ref}
          aria-label="Review before sharing"
          onCancel={(e) => {
            e.preventDefault();
            close();
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (pending.current) return;
              pending.current = true;
              const dialog = ref.current;
              wait(true);
              try {
                await discuss(preview, question, () => !!dialog?.open && dialog.isConnected);
                say("Submitted once. Check Atlas’s response.");
              } catch (e) {
                say(
                  e instanceof Error && e.name === "PreviewUnavailable"
                    ? e.message
                    : "Couldn’t confirm delivery. Check the call before trying again.",
                );
              } finally {
                pending.current = false;
                wait(false);
                close();
              }
            }}
          >
            <h2 tabIndex={-1}>Discuss {name}</h2>
            <p>
              OpenAI receives these previews and your question once. Usage may be billed. Atlas saves the view
              privately.
            </p>
            <div
              className="aa-previews"
              data-expanded={expanded}
              data-images={preview.pieces.every((p) => !!p.image)}
            >
              {preview.pieces.map((p, i) => (
                <div key={i}>
                  <b dir="auto">
                    {i ? "B" : "A"} · {p.description.split("\n")[0]}
                  </b>
                  {p.image ? (
                    <>
                      <button
                        type="button"
                        className="aa-enlarge"
                        aria-label={(expanded ? "Reduce" : "Enlarge") + " previews"}
                        aria-pressed={expanded}
                        onClick={() => enlarge((value) => !value)}
                      >
                        <img src={p.image} alt={"Preview " + (i + 1)} />
                      </button>
                      <details>
                        <summary>Crop and pins</summary>
                        <p>{p.description.split("\n").slice(1).join("\n")}</p>
                      </details>
                    </>
                  ) : (
                    <p dir="auto">{p.description.split("\n").slice(1).join("\n")}</p>
                  )}
                </div>
              ))}
            </div>
            <label>
              Question{" "}
              <input
                value={question}
                onChange={(e) => ask(e.target.value)}
                maxLength={400}
                disabled={busy}
                placeholder="What stands out?"
              />
            </label>
            <div className="aa-row">
              <button type="button" onClick={close}>
                Cancel
              </button>
              <button type="submit" className="aa-main" disabled={busy}>
                {busy ? "Checking…" : "Share once"}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </div>
  );
}
