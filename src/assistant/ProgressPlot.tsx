import { useEffect, useRef } from "react";
import { asPercent, basis, boundary, movement, type Series } from "./readings";
const stamp = (time: number) =>
  new Date(time).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
export function ProgressPlot({
  title,
  data,
  zoom,
  step,
  focusStep,
}: {
  title: string;
  data: Series;
  zoom: number;
  step?: number;
  focusStep?: (n: number | undefined) => void;
}) {
  const plot = useRef<HTMLDivElement>(null);
  const points = data.points;
  const i = step ? step - 1 : points.length - 1;
  const selected = points[i];
  const change = movement(data);
  const split = points.some((r, index) => index > 0 && r.link !== "same");
  useEffect(() => {
    const el = plot.current;
    if (!el) return;
    const show = () => {
      const point = el.querySelector<HTMLElement>('[data-current="true"]');
      if (point) el.scrollLeft = point.offsetLeft + (point.offsetWidth - el.clientWidth) / 2;
    };
    const observer = new ResizeObserver(show);
    observer.observe(el);
    show();
    return () => observer.disconnect();
  }, [i, zoom]);
  return (
    <div
      className="aa-chart aa-progress"
      role="region"
      aria-label={title + " chart"}
      tabIndex={0}
      style={{ fontSize: zoom + "em" }}
    >
      <div className="aa-plot-summary">
        <div>
          <small>{basis(data.method)}</small>
          <strong>{asPercent(data.current)}</strong>
        </div>
        {change && (
          <span className="aa-delta" data-down={change.delta < 0}>
            {change.delta === 0 ? "Unchanged" : (change.delta > 0 ? "+" : "") + change.delta + " pp"}
            <small>Last {change.readings} readings</small>
          </span>
        )}
      </div>
      {points.length ? (
        <>
          <div className="aa-plot" role="group" aria-label={title + " readings"} tabIndex={0} ref={plot}>
            <div
              className="aa-bars"
              style={{ gridTemplateColumns: "repeat(" + points.length + ",minmax(max(42px,2.6em),1fr))" }}
            >
              {points.map((r, n) => {
                const label =
                  "Reading " +
                  (n + 1) +
                  " · " +
                  stamp(r.at) +
                  " · " +
                  asPercent(r.value) +
                  " · " +
                  basis(r.method) +
                  " · " +
                  boundary[r.link];
                const bar = (
                  <>
                    <span>{asPercent(r.value).replace("No reading", "—")}</span>
                    <span className="aa-column">
                      <i style={{ height: (r.value ?? 0) + "%" }} data-empty={r.value === null} />
                    </span>
                    <span>{n + 1}</span>
                  </>
                );
                const props = {
                  "data-current": n === i,
                  "data-break": n > 0 && r.link !== "same",
                  "aria-label": label,
                  title: label,
                  className: "aa-reading",
                };
                return focusStep ? (
                  <button
                    key={n}
                    type="button"
                    {...props}
                    aria-pressed={i === n}
                    onClick={() => focusStep(n + 1)}
                  >
                    {bar}
                  </button>
                ) : (
                  <div key={n} role="img" {...props}>
                    {bar}
                  </div>
                );
              })}
            </div>
          </div>
          {selected && (
            <div className="aa-readout" aria-live="polite">
              <strong>
                Reading {i + 1} · {asPercent(selected.value)}
              </strong>
              <time dateTime={new Date(selected.at).toISOString()}>{stamp(selected.at)}</time>
              <small>
                {basis(selected.method)} · {boundary[selected.link]}
              </small>
            </div>
          )}
          {split && (
            <small className="aa-plot-note">A dashed line separates readings that cannot be compared.</small>
          )}
          {!data.aligned && (
            <small className="aa-plot-note">
              The current value cannot be compared with the saved history.
            </small>
          )}
          <small>
            {data.truncated ? "Recent readings only. " : ""}Changes in recorded order. Spacing does not
            represent time.{change && change.delta !== 0 ? " pp = percentage points." : ""}
          </small>
        </>
      ) : (
        <p>No dated history yet. This is the current tracker reading.</p>
      )}
    </div>
  );
}
