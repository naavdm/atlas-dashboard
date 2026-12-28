import { watch } from "node:fs";
import { digest } from "../files";
import type { CodexLink, Job } from "./contracts";
import { desktopHead, desktopHome, deliveredTurn } from "./codex";
import type { Desktop, Operation } from "./desktop-queue";
import type { Update } from "./worker";

export const desktopFingerprint = (link: CodexLink, prompt: string, base: string) =>
  digest(["desktop", link, prompt, base]);

// Listen only to the local turn index. Changes may be coalesced, or arrive while
// rereading it, so arm before reading and keep a single pending reconciliation.
function observe(dir: string, read: () => Promise<boolean>, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const listener = watch(dir, { persistent: false }, (_event, file) => {
      if (!file || /^thread_history_\d+\.sqlite(?:-wal)?$/.test(file)) schedule();
    });
    let pending = false,
      reading = false,
      done = false,
      timer: NodeJS.Timeout | undefined;
    const timeout = setTimeout(() => end(true), 6 * 60 * 60 * 1000).unref();
    const abort = () => end(false);
    function end(error: boolean) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      listener.close();
      if (error) reject(Error());
      else resolve();
    }
    function schedule() {
      if (done) return;
      pending = true;
      if (!reading && !timer) timer = setTimeout(scan, 350);
    }
    let errors = 0;
    async function scan() {
      timer = undefined;
      if (done) return;
      pending = false;
      reading = true;
      try {
        if (await read()) return end(false);
        errors = 0;
      } catch {
        // During rotation the desktop may briefly have inconsistent companion files.
        if (++errors >= 3) return end(true);
        pending = true;
      } finally {
        reading = false;
      }
      if (pending) schedule();
    }
    listener.on("error", () => end(true));
    signal.addEventListener("abort", abort, { once: true });
    void scan();
  });
}

export async function desktopWorker(
  job: Job,
  link: CodexLink,
  home: string,
  adapter: Desktop,
  action: Operation,
  update: Update,
  signal: AbortSignal,
) {
  let receipt = job.codex!;
  let state = job.status;
  const save = async (status: Job["status"], event: string, output?: string) => {
    signal.throwIfAborted();
    state = status;
    await update({ status, codex: { ...receipt }, ...(output ? { output } : {}) }, event);
  };
  const lookup = () => deliveredTurn(home, link, job.id, job.prompt, receipt.base, receipt.turn);
  async function reconcile() {
    const t = await lookup();
    if (!t) return false;
    const fresh = t.activity.filter((a) => a.ordinal > (receipt.ordinal ?? -1));
    const progress = fresh.map((a) => a.name).join(", ");
    const changed = !receipt.turn || fresh.length > 0;
    receipt = { ...receipt, turn: t.turn, ordinal: fresh.at(-1)?.ordinal ?? receipt.ordinal };
    if (t.status === "completed") {
      if (t.evidence.state === "saved") {
        await save(
          "completed",
          (progress ? progress + " · " : "") +
            (t.evidence.truncated
              ? "Reply matched · excerpt only. Open Codex for the rest."
              : "Exact reply matched. Review the work."),
          t.evidence.output,
        );
      } else if (t.evidence.state === "withheld") {
        await save("completed", "Reply matched but withheld. Review privately in Codex.");
      } else {
        await save("uncertain", "Turn ended without a verifiable final answer. Check Codex.");
      }
      return true;
    }
    if (["failed", "cancelled", "interrupted"].includes(t.status)) {
      await save(t.status === "failed" ? "failed" : "cancelled", "Codex recorded " + t.status + ".");
      return true;
    }
    if (t.status !== "inProgress") throw Error();
    if (changed || state !== "running")
      await save(
        "running",
        progress ? "Codex recorded " + progress : "Delivery confirmed by the saved turn.",
      );
    return false;
  }
  try {
    if (action === "approve") {
      if ((await desktopHead(home, link).catch(() => undefined)) !== receipt.base)
        return await save("blocked", "The chat changed before queueing. Review the latest turn.");
    }
    // A restart, a missing acknowledgement, or a request to cancel may race
    // consumption. Always check the saved turn before touching the queue again.
    if (action !== "approve" && (await reconcile())) return;
    if (!receipt.turn) {
      const result = await adapter.use(home, link, job, action, signal).catch(() => undefined);
      if (!result) {
        await save(
          "uncertain",
          "Desktop acknowledgement missing. Checking for an exact match without resending.",
        );
        return await observe(desktopHome(home), reconcile, signal);
      }
      if (result.state === "blocked")
        return await save("blocked", "Chat busy, changed or already has queued input. Nothing added.");
      if (result.state === "removed")
        return await save("cancelled", "Exact pending message removed from the desktop queue.");
      if (result.state === "queued") {
        receipt = { ...receipt, queueId: result.id };
        await save("queued", "Desktop queue confirmed. Waiting for the original chat.");
        if (action === "approve") {
          try {
            await adapter.open(home, link.thread, signal);
          } catch {
            await save("queued", "Open the linked chat in Codex to continue. Do not resend.");
          }
        }
      } else {
        await save("uncertain", "No pending message found. Checking saved turns without resending.");
      }
    }
    await observe(desktopHome(home), reconcile, signal);
  } catch {
    if (!signal.aborted)
      await save(
        "uncertain",
        "Cannot verify desktop status. Check the original chat, then verify here. Never resent.",
      );
  }
}
