import { PresentView } from "./PresentView";
import { DocumentPane, PassageControls } from "./PassageControls";
import { locate, selectedText } from "./passages";
import { findVisuals, visualLabels, visualKinds } from "./visual-search";
import { ProgressPlot } from "./ProgressPlot";
import { DiscussView } from "./DiscussView";
import type { LiveDiscussion } from "./live-views";
import { useEffect, useRef, useState } from "react";
import {
  Search,
  Image as Photo,
  FileText,
  ChartColumn,
  Workflow,
  ListChecks,
  ArrowLeft,
  Plus,
  Minus,
  RotateCcw,
  Pin,
  Save,
  Trash2,
} from "lucide-react";
import { workspaceRequest } from "./device-client";
import { freshFrame, visualCount, type Command, type Frame, type Visual } from "./contracts";

export async function picture(file: File) {
  if (file.size > 12 * 1024 * 1024 || !["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw Error("Choose a PNG, JPEG or WebP under 12 MB.");
  const bmp = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    for (let edge = 2200; edge >= 600; edge -= 400) {
      const factor = Math.min(1, edge / Math.max(bmp.width, bmp.height));
      canvas.width = Math.max(1, Math.round(factor * bmp.width));
      canvas.height = Math.max(1, Math.round(factor * bmp.height));
      canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/png");
      if (data.length <= 3500000) return data;
    }
  } finally {
    bmp.close();
  }
  throw Error("Image too large. Crop it and try again.");
}

function Image({
  path,
  v,
  f,
  point,
  showPoint,
}: {
  path: string;
  v: Visual;
  f: Frame;
  point?: (x: number, y: number) => void;
  showPoint: boolean;
}) {
  const [data, set] = useState(""),
    [size, resize] = useState({ w: 1, h: 1 }),
    [ratio, setRatio] = useState(1);
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    workspaceRequest<{ data: string }>(path + "/image/" + v.id)
      .then((r) => {
        if (live) set(r.data);
      })
      .catch(() => {
        if (live) set("error");
      });
    const observer = new ResizeObserver(([e]) => resize({ w: e.contentRect.width, h: e.contentRect.height }));
    observer.observe(el.current!);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [v.id, path]);
  const width = Math.min(size.w, size.h * ratio) * f.zoom,
    height = width / ratio;
  const offset = (n: number, max: number, pos: number) =>
    n <= max ? (max - n) / 2 : Math.min(0, Math.max(max - n, max / 2 - (pos * n) / 100));
  return (
    <div className="aa-photo" ref={el}>
      {!data ? (
        "Opening…"
      ) : data === "error" ? (
        "Couldn’t open this image."
      ) : (
        <div
          style={{ width, height, left: offset(width, size.w, f.x), top: offset(height, size.h, f.y) }}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            point?.(
              Math.round((1000 * (e.clientX - r.left)) / r.width) / 10,
              Math.round((1000 * (e.clientY - r.top)) / r.height) / 10,
            );
          }}
        >
          <img
            draggable={false}
            data-visual={v.id}
            src={data}
            alt={v.title}
            onError={() => set("error")}
            onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
          />
          {point &&
            f.marks.map((m, i) => (
              <span key={i} style={{ left: m.x + "%", top: m.y + "%" }} title={m.label}>
                {i + 1}
              </span>
            ))}
          {point && showPoint && <i style={{ left: f.x + "%", top: f.y + "%" }} />}
        </div>
      )}
    </div>
  );
}
function Chart({
  v,
  zoom,
  step,
  focusStep,
}: {
  v: Visual;
  zoom: number;
  step?: number;
  focusStep?: (n: number | undefined) => void;
}) {
  const active = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const row = active.current;
    const pane = row?.closest(".aa-chart");
    if (!row || !pane) return;
    const center = () => {
      pane.scrollTop +=
        row.getBoundingClientRect().top -
        pane.getBoundingClientRect().top -
        (pane.clientHeight - row.clientHeight) / 2;
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [step, v.id, zoom]);
  const count = v.steps.filter((s) => s.done).length;
  return (
    <div className="aa-chart" style={{ fontSize: zoom + "em" }}>
      <>
        {v.kind === "concept" && <div className="aa-flow-title">Proposed flow</div>}
        {v.kind === "plan" && (
          <>
            <b>
              {count} of {v.steps.length} complete
            </b>
            <progress value={count} max={v.steps.length} />
          </>
        )}
        <ol>
          {v.steps.map((s, i) => (
            <li
              data-done={s.done}
              key={i}
              ref={i + 1 === step ? active : undefined}
              aria-current={i + 1 === step ? "step" : undefined}
            >
              {focusStep ? (
                <button
                  className="aa-flow-step"
                  aria-pressed={i + 1 === step}
                  aria-label={"Step " + (i + 1) + " · " + s.title}
                  onClick={() => focusStep(i + 1 === step ? undefined : i + 1)}
                >
                  <b aria-hidden="true">{s.done ? "✓" : i + 1}</b>
                  <span>{s.title}</span>
                </button>
              ) : (
                <>
                  <b>{s.done ? "✓" : i + 1}</b>
                  {s.title}
                </>
              )}
            </li>
          ))}
        </ol>
      </>
    </div>
  );
}
const symbol = {
  image: Photo,
  document: FileText,
  concept: Workflow,
  plan: ListChecks,
  progress: ChartColumn,
};
export function SavedVisuals({
  project,
  items,
  views,
  open,
}: {
  project: string;
  items: Visual[];
  views: Record<string, Frame>;
  open: (frame: Frame) => void;
}) {
  const [query, search] = useState("");
  const [kind, filter] = useState<Visual["kind"] | "">("");
  if (!items.length) return null;
  const matches = findVisuals(items, views, project, { query, kind: kind || undefined }, true);
  const labels = visualLabels(items);
  const [first, second] = matches;
  const show = (v: Visual) => views[v.id] ?? freshFrame(v.id);
  const canCompare =
    second && first.kind === second.kind && (kind || query.trim() || first.title === second.title);
  return (
    <section className="aa-saved-visuals" aria-label="Saved visuals">
      <div className="aa-find-visual">
        <Search aria-hidden="true" />
        <input
          type="search"
          aria-label="Search saved visuals"
          placeholder="Title, pin or text"
          maxLength={120}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      <select value={kind} aria-label="Visual type" onChange={(e) => filter(e.target.value as typeof kind)}>
        <option value="">All visual types</option>
        {Object.entries(visualKinds).map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </select>
      <div className="aa-row">
        <small role="status">
          {matches.length} of {items.length} · Newest first
        </small>
        {canCompare && (
          <button type="button" onClick={() => open({ ...show(first), compare: second.id })}>
            Compare newest two
          </button>
        )}
      </div>
      {!matches.length && <p>No saved visual matches. Try fewer words or another type.</p>}
      {matches.map((v) => {
        const Icon = symbol[v.kind];
        const pins = views[v.id]?.marks.length ?? 0;
        return (
          <button type="button" className="aa-visual-item" key={v.id} onClick={() => open(show(v))}>
            <Icon aria-hidden="true" />
            <span>
              <strong>{labels.get(v.id)}</strong>
              <small>
                {new Date(v.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
                {pins ? " · " + pins + (pins === 1 ? " pin" : " pins") : ""}
              </small>
            </span>
          </button>
        );
      })}
    </section>
  );
}

export function Visuals({
  path,
  items,
  views,
  removable,
  canPresent,
  following,
  stopFollowing,
  current,
  choose,
  write,
  back,
  model,
  discuss,
  projectName,
}: {
  discuss?: LiveDiscussion;
  projectName: string;
  model: string;
  path: string;
  items: Visual[];
  views: Record<string, Frame>;
  removable: boolean;
  canPresent: boolean;
  following?: "live" | "waiting";
  stopFollowing: () => void;
  current: Frame;
  choose: (f: Frame) => void;
  write: (c: Command) => Promise<unknown>;
  back: () => void;
}) {
  const gallery = useRef<HTMLDivElement>(null);
  const [picked, mark] = useState("");
  const [decision, decide] = useState("");
  const [draftView, bind] = useState("");
  const viewKey = JSON.stringify(current);
  const moved = !!decision.trim() && draftView !== viewKey;
  const [decisionState, setDecisionState] = useState<"ready" | "saving" | "saved" | "failed">("ready");
  const [question, ask] = useState(""),
    [checking, check] = useState(false);
  const [label, setLabel] = useState(""),
    [remove, confirm] = useState(false),
    [saved, setSaved] = useState(false);
  const v = items.find((v) => v.id === current.asset),
    second = items.find((v) => v.id === current.compare);
  if (!v) return null;
  const labels = visualLabels(items);
  const f = current,
    update = (patch: Partial<Frame>) => {
      setSaved(false);
      choose({ ...f, ...patch });
    };
  const move = (x: number, y: number) => {
    mark(v.id);
    update({ x: Math.min(100, Math.max(0, x)), y: Math.min(100, Math.max(0, y)) });
  };
  return (
    <section className="aa-visual" aria-label="Visual workspace">
      <div className="aa-row">
        <button aria-label="Back to conversation" onClick={back}>
          <ArrowLeft />
        </button>
        <select
          aria-label="Visual"
          value={v.id}
          onChange={(e) => choose(views[e.target.value] ?? freshFrame(e.target.value))}
        >
          {items.map((o) => (
            <option key={o.id} value={o.id}>
              {labels.get(o.id)}
            </option>
          ))}
        </select>
        {items.length > 1 && (
          <select
            aria-label="Compare with"
            value={second?.id ?? ""}
            onChange={(e) => {
              const compare = e.target.value || undefined;
              const next = items.find((o) => o.id === compare);
              const phrase = selectedText(v, f.passage) || selectedText(second, f.comparePassage);
              update({
                compare,
                comparePassage:
                  next?.kind === "document" && f.passage === null && !phrase ? null : locate(next, phrase),
              });
            }}
          >
            <option value="">Compare</option>
            {items
              .filter((i) => i.id !== v.id)
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {labels.get(o.id)}
                </option>
              ))}
          </select>
        )}
      </div>
      {(v.kind === "document" || second?.kind === "document") && (
        <PassageControls first={v} second={second} frame={f} update={update} />
      )}
      <div
        ref={gallery}
        className="aa-gallery"
        data-compare={!!second}
        tabIndex={0}
        aria-label={
          v.kind === "image"
            ? "Choose a point with arrow keys"
            : v.series
              ? "Highlight a reading with arrow keys"
              : visualCount(v)
                ? "Highlight a step with arrow keys"
                : "Document"
        }
        onKeyDown={(e) => {
          if (
            e.target !== e.currentTarget &&
            !(e.target instanceof Element && e.target.closest("button.aa-reading,button.aa-flow-step"))
          )
            return;
          if (v.kind !== "image") {
            if (visualCount(v) && ["ArrowUp", "ArrowDown"].includes(e.key)) {
              e.preventDefault();
              const direction = e.key === "ArrowUp" ? -1 : 1;
              const origin = f.step ?? (v.series ? visualCount(v) : undefined);
              const n = origin
                ? Math.max(1, Math.min(visualCount(v), origin + direction))
                : direction < 0
                  ? visualCount(v)
                  : 1;
              update({ step: n });
              if (e.target !== e.currentTarget)
                e.currentTarget
                  .querySelectorAll<HTMLButtonElement>(".aa-flow-step,button.aa-reading")
                  [n - 1]?.focus({ preventScroll: true });
            }
            return;
          }
          const step = e.shiftKey ? 1 : 5;
          if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
            e.preventDefault();
            move(
              f.x + (e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0),
              f.y + (e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0),
            );
          }
        }}
      >
        {[v, second].map(
          (item, i) =>
            item && (
              <figure key={item.id}>
                {item.kind === "image" ? (
                  <Image
                    path={path}
                    v={item}
                    f={f}
                    point={i ? undefined : move}
                    showPoint={picked === item.id || f.x !== 50 || f.y !== 50 || f.zoom !== 1}
                  />
                ) : item.kind === "document" ? (
                  <DocumentPane item={item} part={i ? f.comparePassage : f.passage} zoom={f.zoom} />
                ) : item.series ? (
                  <ProgressPlot
                    title={item.title}
                    data={item.series}
                    zoom={f.zoom}
                    step={i ? undefined : f.step}
                    focusStep={i ? undefined : (step) => update({ step })}
                  />
                ) : (
                  <Chart
                    v={item}
                    zoom={f.zoom}
                    step={i ? undefined : f.step}
                    focusStep={i ? undefined : (step) => update({ step })}
                  />
                )}
                <figcaption>
                  {second && (v.kind === "document" || second.kind === "document") && (i ? "B · " : "A · ")}
                  {labels.get(item.id)} · {new Date(item.at).toLocaleDateString()}
                </figcaption>
              </figure>
            ),
        )}
      </div>
      <div className="aa-row">
        <button
          aria-label="Zoom out"
          disabled={f.zoom <= 1}
          onClick={() => update({ zoom: Math.max(1, f.zoom - 0.5) })}
        >
          <Minus />
        </button>
        <output>{Math.round(f.zoom * 100)}%</output>
        <button
          aria-label="Zoom in"
          disabled={f.zoom >= 5}
          onClick={() => update({ zoom: Math.min(5, f.zoom + 0.5) })}
        >
          <Plus />
        </button>
        <button
          aria-label="Reset zoom"
          onClick={() => {
            mark("");
            update({ zoom: 1, x: 50, y: 50 });
          }}
        >
          <RotateCcw />
        </button>
        {removable && (
          <button aria-label="Delete visual" onClick={() => confirm(!remove)}>
            <Trash2 />
          </button>
        )}
        <button
          className="aa-main"
          onClick={() =>
            void write({ type: "show", project: v.project, frame: f })
              .then(() => setSaved(true))
              .catch(() => {})
          }
        >
          <Save />
          {saved ? "Saved" : "Save view"}
        </button>
      </div>
      <div className="aa-view-actions">
        {canPresent && <PresentView key={f.compare ?? ""} path={path} frame={f} />}
        {following && <button aria-label="Stop following" onClick={stopFollowing}>
          {following === "live" ? "Live view" : "Following"} · Stop
        </button>}
        {discuss && (
          <DiscussView
            key={JSON.stringify([projectName, current])}
            name={projectName}
            frame={f}
            gallery={gallery}
            items={items}
            discuss={discuss}
          />
        )}
      </div>
      {remove && (
        <div className="aa-row">
          Remove this visual and saved views? Decision text will stay in history.
          <button
            onClick={() =>
              void write({ type: "remove", asset: v.id })
                .then(back)
                .catch(() => {})
            }
          >
            Delete
          </button>
          <button onClick={() => confirm(false)}>Cancel</button>
        </div>
      )}
      <details className="aa-inspect aa-view-note">
        <summary>Save a decision with this view</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (decisionState === "saving" || moved || !decision.trim()) return;
            setDecisionState("saving");
            void write({
              type: "remember",
              kind: "decision",
              text: decision.trim(),
              project: v.project,
              frame: f,
            })
              .then(() => {
                decide("");
                setDecisionState("saved");
              })
              .catch(() => setDecisionState("failed"));
          }}
        >
          <label>
            Decision
            <textarea
              maxLength={4000}
              value={decision}
              disabled={decisionState === "saving"}
              placeholder="What did you decide?"
              onChange={(e) => {
                if (!decision.trim()) bind(viewKey);
                decide(e.target.value);
                setDecisionState("ready");
              }}
            />
          </label>
          <small>Saves the current zoom, pins and comparison in project history.</small>
          {moved && (
            <>
              <span role="alert">The view changed while you were writing.</span>
              <button type="button" onClick={() => bind(viewKey)}>
                Use the current view
              </button>
            </>
          )}
          <button
            type="submit"
            className="aa-main"
            disabled={moved || decisionState === "saving" || !decision.trim()}
          >
            Save decision
          </button>
          {decisionState === "saved" && (
            <span role="status">Saved with the view in History and decisions.</span>
          )}
          {decisionState === "failed" && (
            <span role="alert">Couldn’t confirm the decision. Check history before trying again.</span>
          )}
        </form>
      </details>
      {v.kind === "image" && model && (
        <details className="aa-inspect">
          <summary>Ask about this image</summary>
          <p>
            Send the entire first image and question once to {model}. The model must support images. Usage may
            be billed.
          </p>
          <form
            className="aa-row"
            onSubmit={(e) => {
              e.preventDefault();
              check(true);
              void write({ type: "inspect", asset: v.id, project: v.project, question, consent: true })
                .then(() => {
                  ask("");
                  back();
                })
                .catch(() => {})
                .finally(() => check(false));
            }}
          >
            <input
              aria-label="Image question"
              required
              maxLength={1000}
              value={question}
              onChange={(e) => ask(e.target.value)}
            />
            <button disabled={checking || !question.trim()}>Send image once</button>
          </form>
        </details>
      )}
      {v.kind === "image" && (
        <>
          <form
            className="aa-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (label.trim()) {
                update({ marks: [...f.marks, { x: f.x, y: f.y, label: label.trim() }] });
                setLabel("");
              }
            }}
          >
            <input
              aria-label="Pin label"
              placeholder="Pick a point, then label it"
              maxLength={120}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
            <button disabled={!label.trim() || f.marks.length === 12}>
              <Pin />
              Pin
            </button>
          </form>
          {f.marks.length > 0 && (
            <div className="aa-pins">
              {f.marks.map((m, i) => (
                <button key={i} onClick={() => update({ x: m.x, y: m.y, zoom: Math.max(2, f.zoom) })}>
                  {i + 1} · {m.label}
                </button>
              ))}
              <button onClick={() => update({ marks: f.marks.slice(0, -1) })}>Undo pin</button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
