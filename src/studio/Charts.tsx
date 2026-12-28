import { useId, useRef, useState, type PointerEvent } from "react";
import { fmt } from "./state";

export type Datum = { label: string; value: number; hint?: string; name?: string; partial?: boolean };
export function Trend({
  data,
  title,
  format = fmt,
  height = 160,
  ceiling = 0,
  mode = "line",
  drill,
  drillLabel = "View records",
}: {
  data: Datum[];
  title: string;
  format?: (n: number) => string;
  height?: number;
  ceiling?: number;
  mode?: "bar" | "line";
  drill?: (index: number) => void;
  drillLabel?: string;
}) {
  const [picked, set] = useState<number | null>(null);
  const press = useRef<{ x: number; y: number } | undefined>(undefined);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const peak = Math.max(ceiling, ...data.map((d) => d.value));
  const max = peak > 0 && drill ? peak : Math.max(peak, 1);
  if (!data.length) return <p className="st-dim">No measurements in this range.</p>;
  const w = 780,
    h = height - 8;
  const x = (i: number) => (w * (i + 0.5)) / data.length;
  const y = (n: number) => h - (h * n) / max + 4;
  const curve = data.map((p, i) => x(i) + "," + y(p.value)).join(" ");
  const ix = Math.min(picked ?? data.length - 1, data.length - 1);
  const point = data[ix];
  const value = format(point.value);
  const stride = Math.ceil(data.length / 5);
  // A single day or one short counter interval should not fill the plot.
  const width = Math.min(drill ? 64 : w, (0.68 * w) / data.length);
  function pointAt(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const index =
      box.width <= 0
        ? ix
        : Math.max(
            0,
            Math.min(data.length - 1, Math.floor((data.length * (e.clientX - box.left)) / box.width)),
          );
    set(index);
    return index;
  }
  return (
    <figure className="st-chart" aria-label={title}>
      <figcaption className="st-between">
        <small>
          {point.name ?? point.label}
          {point.hint ? " · " + point.hint : ""}
        </small>
        <strong>{point.partial ? "≥ " : ""}{value}</strong>
      </figcaption>
      <div
        className="st-chart-interact"
        tabIndex={0}
        role="slider"
        aria-label={title}
        aria-valuemin={1}
        aria-valuemax={data.length}
        aria-valuenow={ix + 1}
        aria-valuetext={
          (point.name ?? point.label) + (point.partial ? " · at least " : " ") + value +
          (point.hint ? " · " + point.hint : "")
        }
        data-interactive={drill ? true : undefined}
        aria-keyshortcuts={drill ? "Enter Space" : undefined}
        onKeyDown={(e) => {
          if (drill && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            drill(ix);
            return;
          }
          if (!["ArrowRight", "ArrowUp", "ArrowLeft", "ArrowDown", "Home", "End"].includes(e.key)) return;
          e.preventDefault();
          set(
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? data.length - 1
                : Math.max(
                    0,
                    Math.min(data.length - 1, ix + (["ArrowRight", "ArrowUp"].includes(e.key) ? 1 : -1)),
                  ),
          );
        }}
        onPointerDown={(e) => {
          pointAt(e);
          if (drill && e.isPrimary && e.button === 0) press.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerUp={(e) => {
          const start = press.current;
          press.current = undefined;
          // On touch, tapping previews the bar. The explicit action below
          // avoids navigating when the user is only exploring or scrolling.
          if (e.pointerType !== "touch" && start && Math.hypot(start.x - e.clientX, start.y - e.clientY) < 8)
            drill?.(pointAt(e));
        }}
        onPointerMove={pointAt}
        onPointerLeave={(e) => {
          press.current = undefined;
          if (e.pointerType === "mouse") set(null);
        }}
        onPointerCancel={() => {
          press.current = undefined;
          set(null);
        }}
        onBlur={(e) => {
          if (!(drill && e.currentTarget.parentElement?.contains(e.relatedTarget as Node | null))) set(null);
        }}
      >
        <svg
          width="100%"
          height={height}
          viewBox={"0 0 " + w + " " + height}
          preserveAspectRatio="none"
          aria-hidden
        >
          <defs>
            <linearGradient id={uid} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".4" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0, 0.25, 0.5, 0.75, 1].map((v) => (
            <line key={v} x1="0" x2={w} y1={y(max * v)} y2={y(max * v)} stroke="#154055" />
          ))}
          {mode === "bar" ? (
            data.map((d, i) => (
              <rect
                key={i}
                x={x(i) - width / 2}
                width={width}
                y={y(d.value)}
                height={Math.max(0, y(0) - y(d.value))}
                fill="currentColor"
                opacity={ix === i ? 1 : 0.52}
                rx="2"
              />
            ))
          ) : (
            <>
              <polygon
                points={x(0) + "," + y(0) + " " + curve + " " + x(data.length - 1) + "," + y(0)}
                fill={"url(#" + uid + ")"}
              />
              <polyline
                vectorEffect="non-scaling-stroke"
                stroke="currentColor"
                strokeWidth="2"
                fill="none"
                points={curve}
              />
            </>
          )}
          <line x1={x(ix)} x2={x(ix)} y1={4} y2={height - 4} stroke="currentColor" strokeDasharray="4 4" />
          <circle cx={x(ix)} cy={y(point.value)} r={4} fill="currentColor" />
        </svg>
      </div>
      <div className="st-axis">
        {data.map((d, i) =>
          (i % stride === 0 && data.length - 1 - i >= stride * 0.65) || i === data.length - 1 ? (
            <small key={i}>{d.label}</small>
          ) : null,
        )}
      </div>
      {drill && (
        <button className="st-link usage-view" type="button" onClick={() => drill(ix)}>
          {drillLabel} · {point.name ?? point.label}
        </button>
      )}
    </figure>
  );
}
