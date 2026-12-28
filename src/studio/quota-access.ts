import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { observeReader, quotaTools, readerMark, watchBoundaries } from "./quota-boundary";
import { useQueryClient } from "@tanstack/react-query";
import { projectPickerPage } from "@shared/project-folder";
import type { Workspace } from "./state";

type Tool = keyof Workspace["quotaSources"];
type Desktop = Window & {
  atlasQuota?: {
    change(): Promise<unknown>;
    subscribe(listener: (tool: Tool, enabled: boolean) => void): () => void;
  };
};

export function desktopQuotaReader(preview?: boolean) {
  if (
    preview ||
    window !== window.top ||
    !projectPickerPage(location.href) ||
    document.documentElement.hasAttribute("data-atlas-preview")
  )
    return;
  const reader = (window as Desktop).atlasQuota;
  if (typeof reader?.change === "function" && typeof reader.subscribe === "function") return reader;
}

export const useReaderMark = (tool: Tool) => useSyncExternalStore(watchBoundaries, () => readerMark(tool));

// The native menu and the in-app button share one confirmation path. Only a
// native notification changes authorization, never a DOM event or a dialog draft.
export function useDesktopQuota({ id, preview, quotaSources }: Workspace) {
  const client = useQueryClient();
  // Also notice explicit browser-launcher flag changes. Source failures do not
  // change authorization. A plain restart keeps the existing chart.
  useLayoutEffect(() => {
    if (!preview) for (const tool of quotaTools) observeReader(id, tool, quotaSources[tool]);
  }, [id, preview, quotaSources.codex, quotaSources.claude]);
  useEffect(
    () =>
      desktopQuotaReader(preview)?.subscribe((tool, enabled) => {
        if ((tool !== "codex" && tool !== "claude") || typeof enabled !== "boolean") return;
        const key = ["workspace"];
        const list = client.getQueryData<Workspace[] | "recover">(key);
        const current = Array.isArray(list) ? list[0] : undefined;
        if (!current || current.id !== id || current.preview) return;
        const before = readerMark(tool);
        observeReader(id, tool, enabled);
        if (current.quotaSources[tool] === enabled && before === readerMark(tool)) return;
        // Unsubscribe in-flight observers and forget the last volatile reading on
        // both transitions. History is separate and stays under device controls.
        client.removeQueries({ queryKey: ["atlas-home", "quota", id, tool], exact: true });
        if (tool === "claude")
          client.removeQueries({ queryKey: ["atlas-home", "claude-context", id], exact: true });
        client.setQueryData<Workspace[]>(key, [
          { ...current, quotaSources: { ...current.quotaSources, [tool]: enabled } },
        ]);
      }),
    [client, id, preview],
  );
}
