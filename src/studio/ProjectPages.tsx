import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import "./project-pages.css";

const size = 24;

// Apply only after filtering and sorting. Totals, dependencies and the
// date range of the roadmap must include projects on every page.
export function useProjectPages<T>(items: T[], scope: string, home = false, initialItem = 0) {
  const [picked, set] = useState(() => ({ scope, index: Math.floor(Math.max(0, initialItem) / size) }));
  const control = useRef<HTMLDivElement>(null);
  const fromEnd = useRef(false);
  const pages = Math.ceil(items.length / size);
  const index = picked.scope === scope ? Math.max(0, Math.min(picked.index, pages - 1)) : 0;
  if (picked.scope !== scope || picked.index !== index) set({ scope, index });
  const start = index * size;
  const step = (i: number, after = false) => {
    if (i < 0 || i >= pages || i === index) return;
    fromEnd.current = after || home;
    set({ scope, index: i });
  };
  useLayoutEffect(() => {
    if (!fromEnd.current) return;
    fromEnd.current = false;
    const nav = control.current;
    if (!nav) return;
    if (home) {
      // The widget has its own scroller. Leave the dashboard at the same position.
      const shelf = nav.parentElement;
      if (shelf) {
        shelf.scrollTop = 0;
        shelf.querySelector<HTMLButtonElement>(".pr-card")?.focus({ preventScroll: true });
      }
    } else {
      nav.querySelector("select")?.focus({ preventScroll: true });
      nav.scrollIntoView({ block: "start" });
    }
  }, [index, home]);

  return {
    items: pages > 1 ? items.slice(start, start + size) : items,
    controls: pages > 1 && (
      <div className="project-pages" ref={control} role="group" aria-label="Browse projects">
        <button
          type="button"
          aria-label="Previous projects"
          aria-disabled={!index}
          onClick={() => step(index - 1)}
        >
          <ChevronLeft size={16} aria-hidden />
        </button>
        <select
          className="st-auto"
          aria-label="Project range"
          value={index}
          onChange={(e) => step(Number(e.target.value))}
        >
          {Array.from({ length: pages }, (_, i) => (
            <option key={i} value={i}>
              {i * size + 1}–{Math.min((i + 1) * size, items.length)} of {items.length}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="Next projects"
          aria-disabled={index + 1 >= pages}
          onClick={() => step(index + 1)}
        >
          <ChevronRight size={16} aria-hidden />
        </button>
      </div>
    ),
    more: !home && pages > 1 && (
      <div className="st-tools">
        <button
          className="st-link"
          type="button"
          onClick={() => step(index + 1 < pages ? index + 1 : 0, true)}
        >
          {index + 1 < pages
            ? "Next " +
              Math.min(size, items.length - start - size) +
              " " +
              (items.length - start - size === 1 ? "project" : "projects")
            : "First projects"}
        </button>
      </div>
    ),
  };
}
