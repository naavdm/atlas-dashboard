// The same validation and accounting routines serve synchronous callers
// (including the local server) and the large-history browser reader.
export type Steps<T> = Generator<void, T, void>;

export function finish<T>(task: Steps<T>): T {
  for (;;) {
    const next = task.next();
    if (next.done) return next.value;
  }
}

// Yield between batches to let input, painting and navigation proceed.
// A closed view can cancel its GET. Writes must always finish. No idle timer.
export async function responsive<T>(task: Steps<T>, signal?: AbortSignal): Promise<T> {
  let start = performance.now();
  let turns = 0;
  for (;;) {
    if (signal?.aborted) throw new DOMException("Read cancelled.", "AbortError");
    const next = task.next();
    if (performance.now() - start >= 10) {
      // Browser continuations can outrank ordinary timers. Periodically
      // let queued UI updates (including splash dismissal) take their turn
      // without paying a nested timer delay for every batch.
      const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
      if (typeof scheduler?.yield === "function" && ++turns % 4 !== 0) await scheduler.yield();
      else await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (signal?.aborted) throw new DOMException("Read cancelled.", "AbortError");
      start = performance.now();
    }
    if (next.done) return next.value;
  }
}
