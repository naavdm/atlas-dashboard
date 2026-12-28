// A connection check can confirm the existing lease only. It has no way to
// create a session, acquire a microphone, replay a turn or dispatch work.
export type LinkStatus = "live" | "recovering" | "background";
export type LinkIssue = "offline" | "background" | "transport";
type Health = { remaining: number } | "retry" | "ended";
type Hooks = {
  check: (signal: AbortSignal, activity: boolean) => Promise<Health>;
  show: (state: LinkStatus, remaining?: number) => void;
  end: (reason: string) => void;
};
type Clock = { now: () => number; after: (delay: number, fn: () => void) => () => void };
const localClock = (): Clock => {
  // A phone can suspend timers. Check elapsed time again before every
  // restoration, including the first event after screen lock or sleep.
  const wall = Date.now(),
    tick = performance.now();
  return {
    now: () => Math.max(Date.now() - wall, performance.now() - tick),
    after: (delay, fn) => {
      const t = window.setTimeout(fn, delay);
      return () => clearTimeout(t);
    },
  };
};
const lost = "Connection lost. Start another call when ready.";
export class VoiceConnection {
  private holds = new Set<LinkIssue>();
  private interrupted?: number;
  private hidden?: number;
  private validUntil = Infinity;
  private speechUntil = Infinity;
  private retry = 0;
  private running = false;
  private closed = false;
  private active?: AbortController;
  private cancelBeat?: () => void;
  private cancelLimit?: () => void;
  private cancelCheck?: () => void;
  private spoke = false;
  constructor(
    private hooks: Hooks,
    private clock: Clock = localClock(),
  ) {}
  get status(): LinkStatus {
    if (this.holds.has("background")) return "background";
    return this.interrupted === undefined ? "live" : "recovering";
  }
  private limit() {
    return Math.min(
      this.validUntil,
      (this.interrupted ?? Infinity) + 18000,
      (this.hidden ?? Infinity) + 15000,
      this.interrupted === undefined ? Infinity : this.speechUntil,
    );
  }
  private current() {
    if (this.closed) return false;
    if (this.clock.now() < this.limit()) return true;
    this.finish(this.hidden !== undefined ? "Call ended while Atlas was in the background." : lost);
    return false;
  }
  usable() {
    return this.current() && this.status === "live";
  }
  activity() {
    if (this.usable()) this.spoke = true;
  }
  begin() {
    if (this.running || !this.current()) return;
    this.running = true;
    // The server stops an abandoned call after 25 seconds. Leave time to send
    // a final hangup even if the last request or response went missing.
    this.validUntil = this.clock.now() + 21000;
    this.watch();
    if (!this.holds.size) void this.probe();
  }
  private watch() {
    this.cancelLimit?.();
    const limit = this.limit();
    if (!this.closed && Number.isFinite(limit)) {
      this.cancelLimit = this.clock.after(Math.max(1, limit - this.clock.now()), () => {
        if (this.current()) this.watch();
      });
    }
  }
  private interrupt() {
    this.interrupted ??= this.clock.now();
    this.spoke = false;
    this.hooks.show(this.status);
    this.watch();
  }
  hold(reason: LinkIssue, blocked: boolean) {
    if (!this.current() || this.holds.has(reason) === blocked) return;
    if (blocked) {
      this.holds.add(reason);
      if (reason === "background") this.hidden = this.clock.now();
      this.cancelPending();
      this.interrupt();
    } else {
      this.holds.delete(reason);
      // Keep the original deadline until the host confirms the same lease.
      this.hooks.show(this.status);
      if (!this.holds.size && this.running) void this.probe();
    }
  }
  private cancelPending() {
    this.cancelBeat?.();
    this.cancelCheck?.();
    const pending = this.active;
    this.active = undefined;
    pending?.abort();
  }
  private schedule(delay: number) {
    this.cancelBeat?.();
    this.cancelBeat = this.clock.after(delay, () => void this.probe());
  }
  private retryLater() {
    if (!this.current()) return;
    this.interrupt();
    if (this.current()) this.schedule(Math.min(4000, 1000 * 2 ** this.retry++));
  }
  private async probe() {
    if (!this.current() || this.active || this.holds.size) return;
    const request = new AbortController();
    this.active = request;
    const sent = this.clock.now(),
      activity = this.spoke;
    this.spoke = false;
    this.cancelCheck = this.clock.after(4000, () => {
      if (this.active !== request) return;
      this.active = undefined;
      request.abort();
      this.retryLater();
    });
    let result: Health;
    try {
      result = await this.hooks.check(request.signal, activity);
    } catch {
      result = "ended";
    }
    // A hung request, hidden tab or network change may have invalidated this
    // response even if the browser delivered it after cancellation.
    if (this.active !== request || !this.current()) return;
    this.active = undefined;
    this.cancelCheck?.();
    if (result === "retry") return this.retryLater();
    if (result === "ended" || !Number.isInteger(result.remaining) || result.remaining <= 0) {
      this.finish("The call ended. Start another call when ready.");
      return;
    }
    if (this.clock.now() - sent >= Math.min(4000, result.remaining * 1000)) return this.retryLater();
    this.validUntil = sent + 21000;
    this.speechUntil = sent + result.remaining * 1000;
    this.hidden = this.interrupted = undefined;
    this.retry = 0;
    this.hooks.show("live", result.remaining);
    this.watch();
    this.schedule(5000);
  }
  private finish(message: string) {
    this.close();
    this.hooks.end(message);
  }
  close() {
    this.closed = true;
    this.cancelPending();
    this.cancelLimit?.();
  }
}

// Only timeout, transient network failures and explicit gateway unavailability
// can be retried. Never retry a rejected session, workspace or permission.
export async function voiceHealth(send: () => Promise<Response>): Promise<Health> {
  let res: Response;
  try {
    res = await send();
  } catch (e) {
    return e instanceof TypeError ||
      (e instanceof Error && ["NetworkError", "TimeoutError", "AbortError"].includes(e.name))
      ? "retry"
      : "ended";
  }
  if ([408, 502, 503, 504].includes(res.status)) return "retry";
  if (!res.ok) return "ended";
  try {
    const data = await res.json();
    if (Number.isInteger(data?.remaining) && data.remaining > 0 && data.remaining <= 60)
      return { remaining: data.remaining };
  } catch {
    /* An invalid response cannot verify this call. */
  }
  return "ended";
}
