import { useEffect, useRef, useState } from "react";
import { workspaceRequest } from "./device-client";
import { categories, type Category, type SearchResult } from "./memory";

const names: Record<Category, string> = {
  all: "All entries",
  decisions: "Decisions",
  notes: "Notes & imports",
  calls: "Calls",
  visuals: "Visuals",
  messages: "Messages",
};
type Selection = { query: string; category: Category; before?: string; around?: string };
const empty: Selection = { query: "", category: "all" };

export function useMemoryPanel(path: string, active: boolean, project: string, revision?: number) {
  const [selection, set] = useState<Selection>(empty);
  const [page, show] = useState<{ key: string; result?: SearchResult; error?: string }>();
  const [retry, again] = useState(0);
  const { category, query, before, around } = selection;
  const key = JSON.stringify([path, project, selection, revision, retry]);
  const current = page?.key === key ? page : undefined;
  const result = current?.result;
  const pending = useRef<{ project: string; selection: Selection } | undefined>(undefined);
  const lookup = (target: string, query: string, category: Category) => {
    const selection = { query, category };
    if (target === project) set(selection);
    else pending.current = { project: target, selection };
  };
  // A different project can never inherit a cursor, selected entry or outstanding response.
  useEffect(() => {
    set(pending.current?.project === project ? pending.current.selection : empty);
    pending.current = undefined;
    show(undefined);
  }, [project, path]);
  useEffect(() => {
    if (!active) {
      show(undefined);
      return;
    }
    let closed = false;
    const timer = setTimeout(
      () => {
        void workspaceRequest<SearchResult>(path + "/history/search", "POST", {
          project,
          query,
          category,
          ...(around ? { around } : before ? { before } : {}),
        })
          .then((data) => {
            if (!closed) show({ key, result: data });
          })
          .catch(() => {
            if (!closed)
              show({
                key,
                error:
                  before || around
                    ? "This entry may have changed. Return to the latest results."
                    : "Couldn’t search history. Check the connection and use a few words without secrets.",
              });
          });
      },
      query && !before && !around ? 280 : 0,
    );
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [active, key, project, path, query, category, before, around]);
  const latest = () => set({ category, query });
  const controls = (
    <div className="aa-memory">
      <div className="aa-memory-search">
        <input
          type="search"
          aria-label="Search saved history"
          autoComplete="off"
          maxLength={120}
          value={query}
          placeholder="Search saved history"
          onChange={(e) => set({ category, query: e.target.value })}
        />
        <select
          aria-label="History type"
          value={category}
          onChange={(e) => set({ query, category: e.target.value as Category })}
        >
          {categories.map((c) => (
            <option key={c} value={c}>
              {names[c]}
            </option>
          ))}
        </select>
      </div>
      <div className="aa-memory-actions">
        <span role="status">
          {current?.error
            ? current.error
            : !result
              ? "Searching…"
              : around
                ? "Nearby entries in the same project"
                : !result.total
                  ? "No matches in saved history."
                  : (result.lines.length === result.total
                      ? result.total
                      : result.lines.length + " of " + result.total) +
                    (result.total === 1 ? " entry" : " entries")}
        </span>
        {current?.error && <button onClick={() => again((v) => v + 1)}>Retry</button>}
        {around ? (
          <button onClick={() => set({ query, category, before })}>Back to results</button>
        ) : (
          <>
            {before && <button onClick={latest}>Latest</button>}
            {result?.earlier && (
              <button onClick={() => set({ category, query, before: result.lines[0].id })}>
                Earlier entries
              </button>
            )}
          </>
        )}
        {(query || category !== "all" || !!current?.error) && (
          <button
            onClick={() => {
              set(empty);
              again((v) => v + 1);
            }}
          >
            Clear
          </button>
        )}
      </div>
    </div>
  );
  return {
    lookup,
    controls,
    around,
    entries: result?.lines ?? [],
    reveal: (around: string) => set({ ...empty, around }),
    context: (id: string) => set({ ...selection, around: id }),
  };
}
