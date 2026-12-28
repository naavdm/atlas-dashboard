import { watchDevice } from "./watch-device";
import { z } from "zod";
import {
  checkReport,
  compareCost,
  CostError,
  stop,
  type SavedCost,
  type CostReport,
} from "@shared/cost-reports";

// Deliberately separate from dashboard recovery, planner and API databases.
// Opening Tools never loads reports into the workspace or usage cache.
export type CostBook = { revision: string; entries: SavedCost[] };
export type CostChange =
  | { action: "clear" }
  | { action: "remove"; id: string }
  | { action: "save"; report: CostReport; replace?: string };
export const emptyBook: CostBook = { revision: "", entries: [] };

export function watchCosts(id: string, check: () => void) {
  return watchDevice("atlas-organization-costs:" + id, check);
}

const invalid =
  "Saved reports could not be opened. Keep this browser profile and try a compatible Atlas version.";
const row = z
  .object({
    version: z.literal(1),
    revision: z.string().uuid(),
    entries: z
      .array(
        z
          .object({ id: z.string().uuid(), savedAt: z.number().int().positive(), report: z.unknown() })
          .strict(),
      )
      .max(60),
  })
  .strict();
function unpack(raw: unknown): CostBook {
  if (raw === undefined) return emptyBook;
  const parsed = row.safeParse(raw);
  if (!parsed.success) stop(invalid);
  const { revision } = parsed.data;
  const entries: SavedCost[] = [];
  for (const entry of parsed.data.entries) {
    const report = checkReport(entry.report);
    if (entries.some((r) => r.id === entry.id) || compareCost(entries, report).state !== "new") stop(invalid);
    entries.push({ ...entry, report });
  }
  return { entries, revision };
}
export function changeCosts(book: CostBook, revision: string, change: CostChange) {
  if (book.revision !== revision)
    stop("Another tab changed these reports. Reload the list and review again.");
  const prior = book.entries;
  let entries: SavedCost[] = [];
  if (change.action === "remove") {
    entries = prior.filter((e) => e.id !== change.id);
    if (entries.length === prior.length) stop("This report changed. Reload the saved list.");
  } else if (change.action === "save") {
    const report = checkReport(change.report);
    const match = compareCost(prior, report);
    if (
      match.state === "new"
        ? !!change.replace
        : match.state !== "replace" || change.replace !== match.entry.id
    )
      stop("Check for duplicates or overlapping periods before saving.");
    entries = [
      { report, id: crypto.randomUUID(), savedAt: Date.now() },
      ...prior.filter((e) => e.id !== change.replace),
    ];
    if (entries.length > 60 || JSON.stringify(entries).length > 6 * 1024 * 1024)
      stop("Your saved reports are at the device limit. Export and remove an older report first.");
  }
  return { entries, revision: crypto.randomUUID() };
}

// Check and write in the same IndexedDB transaction. A second window cannot
// silently discard a new report or restore a summary after its owner cleared it.
export function readCosts(id: string, write?: { revision: string; change: CostChange }): Promise<CostBook> {
  const inaccessible = "Browser storage is unavailable. You can still review a file and export its summary.";
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("atlas-organization-costs", 1);
    let expired = false;
    const failure = () => {
      expired = true;
      reject(new CostError(inaccessible));
    };
    open.onblocked = failure;
    open.onerror = failure;
    open.onupgradeneeded = () => open.result.createObjectStore("workspaces");
    open.onsuccess = () => {
      const db = open.result;
      if (expired) {
        db.close();
        return;
      }
      try {
        const tx = db.transaction("workspaces", write ? "readwrite" : "readonly");
        const store = tx.objectStore("workspaces");
        const query = store.get(id);
        let result = emptyBook;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () =>
          reject(
            new CostError(
              tx.error?.name === "QuotaExceededError"
                ? "Device storage is full. Export the summary or free some space."
                : inaccessible,
            ),
          );
        query.onsuccess = () => {
          try {
            const book = unpack(query.result);
            result = write ? changeCosts(book, write.revision, write.change) : book;
            if (write) store.put({ version: 1, ...result }, id);
          } catch (error) {
            reject(error instanceof CostError ? error : new CostError(invalid));
            tx.abort();
          }
        };
      } catch {
        failure();
      } finally {
        db.close();
      }
    };
  });
}
