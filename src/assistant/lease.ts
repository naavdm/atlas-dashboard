import { randomUUID } from "node:crypto";
import { z } from "zod";
import { LocalError, Queue, readJson, writeJson } from "../files";
import { bounded, liveRequest, liveUrl } from "./providers";
import type { Connection } from "./contracts";

const providerId = z.string().regex(/^[A-Za-z0-9_-]{1,180}$/);
const saved = z
  .strictObject({
    id: z.uuid(),
    remote: providerId,
    start: z.number(),
    until: z.number(),
    ending: z.boolean(),
    // A provider-confirmed stop may still need a local accounting write.
    seconds: z.int().nonnegative().optional(),
  })
  .nullable();
type Lease = NonNullable<z.infer<typeof saved>>;
// Only the server sees provider session IDs. Closing a tab is not confirmation of hangup.
export class VoiceLease {
  private queue = new Queue();
  private lease?: Lease;
  private loaded = false;
  private seen = 0;
  private spoke = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private attempts = 0;
  private retryAt?: number;
  private ticket = "";
  private statusVersion = Date.now();
  get version() {
    return this.statusVersion;
  }
  private announce() {
    this.statusVersion = Math.max(this.statusVersion + 1, Date.now());
    this.changed();
  }
  // An opaque ticket identifies this attempt only. Never return the provider
  // ID or the client call ID. The latter is also used to authorize heartbeats.
  get recovery() {
    if (!this.lease || !this.ticket) return;
    return {
      ticket: this.ticket,
      startedAt: this.lease.start,
      attempts: this.attempts,
      ...(this.lease.seconds !== undefined ? { saving: true } : {}),
      retryAt: this.retryAt,
    };
  }
  recoverableBy(id: string | undefined, ticket: string) {
    return !!id && this.lease?.id === id && !!ticket && ticket === this.ticket;
  }
  force(ticket?: string, ownerCall?: string) {
    const target = this.lease;
    return this.queue.run(async () => {
      await this.restore();
      if (!this.lease && !this.starting) return { ended: true };
      if (
        !target ||
        target !== this.lease ||
        !ticket ||
        ticket !== this.ticket ||
        (ownerCall !== undefined && ownerCall !== target.id)
      )
        throw new LocalError(409, "The call changed. Check its current status before trying again.");
      return { ended: await this.finish() };
    });
  }
  private starting = "";
  private viewsAllowed = false;
  private memoryAllowed = false;
  private dayAllowed = false;
  private taskSearchAllowed = false;
  private agentChecksAllowed = false;
  canCheckAgent(id: string) {
    return this.agentChecksAllowed && this.currentForRead(id);
  }
  canReadTasks(id: string) {
    return this.taskSearchAllowed && this.currentForRead(id);
  }
  canPlan(id: string) {
    return this.dayAllowed && this.currentForRead(id);
  }
  canSearch(id: string) {
    return this.memoryAllowed && this.currentForRead(id);
  }
  private currentForRead(id: string) {
    return (
      this.accepts(id) && this.now() < Math.min(this.seen + 25000, this.spoke + 60000, this.lease!.until)
    );
  }
  canDiscuss(id: string) {
    return (
      this.viewsAllowed &&
      this.accepts(id) &&
      this.now() < Math.min(this.seen + 25000, this.spoke + 60000, this.lease!.until)
    );
  }
  private cancelled = new Set<string>();
  constructor(
    private file: string,
    private key: string,
    private charge: (seconds: number, id: string, start: number) => Promise<void>,
    private send = fetch,
    private now = Date.now,
    private changed: () => void = () => {},
  ) {}
  get state() {
    if (this.lease?.ending) return "unconfirmed";
    if (this.lease && this.ticket) return "connected";
    return this.starting ? "connecting" : "";
  }
  owns(id: string) {
    return this.lease?.id === id;
  }
  accepts(id: string) {
    return this.lease?.id === id && !this.lease.ending;
  }
  private async restore() {
    if (this.loaded) return;
    const lease = await readJson(this.file, saved, 2048, () => null);
    this.loaded = true;
    if (lease) {
      this.lease = lease;
      await this.finish();
    }
  }
  recover() {
    // A snapshot must stay available during a slow provider hangup.
    return this.loaded ? Promise.resolve() : this.queue.run(() => this.restore());
  }
  private watch() {
    clearTimeout(this.timer);
    const l = this.lease;
    if (!l) return;
    const delay = l.ending
      ? Math.min(60000, 1000 * 2 ** Math.min(6, this.attempts))
      : Math.max(1, Math.min(this.seen + 25000, this.spoke + 60000, l.until) - this.now());
    if (l.ending) this.retryAt = this.now() + delay;
    const ticket = this.ticket;
    this.timer = setTimeout(
      () =>
        void this.queue
          .run(async () => {
            if (this.lease !== l || ticket !== this.ticket) return;
            if (l.ending || this.now() >= Math.min(this.seen + 25000, this.spoke + 60000, l.until))
              await this.finish();
            else this.watch();
          })
          .catch(() => this.watch()),
      delay,
    );
    this.timer.unref();
  }
  private async finish() {
    const lease = this.lease;
    if (!lease) return true;
    lease.ending = true;
    this.retryAt = undefined;
    this.ticket = randomUUID();
    this.announce();
    clearTimeout(this.timer);
    try {
      if (lease.seconds === undefined) {
        if (!this.key) throw Error();
        const response = await this.send(liveUrl + "/" + lease.remote + "/hangup", {
          method: "POST",
          headers: { Authorization: "Bearer " + this.key },
          redirect: "error",
          signal: AbortSignal.timeout(5000),
        });
        await response.body?.cancel();
        if (!response.ok && response.status !== 404) throw Error();
        lease.seconds = Math.max(0, Math.ceil((this.now() - lease.start) / 1000));
      }
      // Persist the original duration before settlement. Disk retries must never
      // extend a completed call or contact its provider again. Keep the lease
      // visible until the journal has recorded the matching reservation.
      await writeJson(this.file, lease, 2048);
      await this.charge(lease.seconds, lease.id, lease.start);
      await writeJson(this.file, null, 2048);
    } catch {
      this.attempts++;
      this.ticket = randomUUID();
      this.watch();
      this.announce();
      return false;
    }
    this.lease = undefined;
    this.ticket = "";
    this.attempts = 0;
    this.announce();
    return true;
  }
  stop(id?: string) {
    if (this.starting && (!id || this.starting === id)) this.cancelled.add(this.starting);
    return this.queue.run(async () => {
      await this.restore();
      if (id && this.lease?.id !== id) return { ended: true };
      return { ended: await this.finish() };
    });
  }
  beat(id: string, activity: boolean) {
    if (!this.accepts(id) || this.now() >= Math.min(this.seen + 25000, this.spoke + 60000, this.lease!.until))
      throw new LocalError(409, "The call has ended. Reconnect when ready.");
    this.seen = this.now();
    if (activity) this.spoke = this.seen;
    this.watch();
    return { remaining: Math.ceil((Math.min(this.spoke + 60000, this.lease!.until) - this.seen) / 1000) };
  }
  start(
    id: string,
    offer: string,
    notes: string,
    driving: boolean,
    minutes: number,
    memory = false,
    day = false,
    reserve?: (start: number) => Promise<number>,
    undoUnsent?: () => Promise<void>,
    tasks = false,
    agentChecks = false,
  ): Promise<Connection> {
    if (this.starting || !this.key) throw new LocalError(409, "Check voice setup or end the previous call.");
    this.starting = id;
    this.announce();
    return this.queue
      .run(async () => {
        await this.restore();
        if (this.lease || this.cancelled.has(id)) throw new LocalError(409, "End the previous call first.");
        const start = this.now();
        // Keep the reservation inside the one-call lock, outside the provider
        // error handler so a local limit cannot be mistaken for a paid failure.
        const seconds = reserve ? await reserve(start) : minutes * 60;
        if (this.cancelled.has(id) || this.now() >= start + seconds * 1000) {
          // No request left the host. A later ambiguous network error must
          // keep its reservation instead of silently restoring the allowance.
          await undoUnsent?.();
          throw new LocalError(409, "The call was cancelled before it connected.");
        }
        try {
          const data = await bounded(
            await this.send(liveUrl, {
              method: "POST",
              headers: { Authorization: "Bearer " + this.key, "Content-Type": "application/json" },
              redirect: "error",
              signal: AbortSignal.timeout(12000),
              body: JSON.stringify(liveRequest(offer, notes, driving, !!notes, memory, day, tasks, agentChecks)),
            }),
            64000,
          );
          const remote = providerId.parse(data?.session?.id);
          const until = Math.min(
            start + seconds * 1000,
            typeof data.session.expires_at === "number" ? data.session.expires_at * 1000 : Infinity,
          );
          this.lease = { id, remote, start, until, ending: false };
          await writeJson(this.file, this.lease, 2048);
          if (
            this.cancelled.has(id) ||
            until <= this.now() ||
            data.transport?.type !== "webrtc" ||
            (data.session.model && data.session.model !== "gpt-live-1.1")
          )
            throw Error();
          const answer = z.string().startsWith("v=0").max(16000).parse(data.transport.sdp);
          this.viewsAllowed = !!notes && !driving;
          this.memoryAllowed = !!notes && memory;
          this.dayAllowed = !!notes && day;
          this.taskSearchAllowed = !!notes && tasks;
          this.agentChecksAllowed = !!notes && agentChecks;
          this.seen = this.spoke = this.now();
          this.ticket = randomUUID();
          this.watch();
          return { answer, until, remainingMs: Math.max(0, until - this.now()) };
        } catch {
          if (this.lease) await this.finish();
          throw new LocalError(
            503,
            "Voice connection could not be verified. Check provider usage before retrying.",
          );
        }
      })
      .finally(() => {
        this.starting = "";
        this.cancelled.delete(id);
        this.announce();
      });
  }
}
