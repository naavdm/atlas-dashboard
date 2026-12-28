import { randomUUID } from "node:crypto";
import { z } from "zod";
import { LocalError } from "../files";
import { frame, type Visual } from "./contracts";

// No labels, document text, titles, image bytes, device details or credentials
// belong on the viewing channel. Each screen resolves saved data locally.
const position = frame.omit({ marks: true });
const packet = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("begin"), key: z.uuid(), view: position }),
  z.strictObject({ type: z.literal("move"), key: z.uuid(), view: position, n: z.int().positive() }),
  z.strictObject({ type: z.literal("stop"), key: z.uuid() }),
]);
type View = z.infer<typeof position>;
type Access = { id: string; check(): void };
type Stage = {
  key: string;
  owner?: Access;
  view: View;
  n: number;
  cursor: string;
  until: number;
  primary: Visual;
  second?: Visual;
};
const expired = () => new LocalError(409, "This presentation ended or changed. Start again from the visual.");
const ttl = 24000;

// One short-lived presentation per workspace. The journal queue serializes
// begin/move/stop with visual deletion. Motion never writes a journal revision.
export class ScreenRelay {
  private stage?: Stage;
  // A stop can overtake its begin request. Remember recently ended keys
  // in memory so a late delivery cannot reopen an abandoned view.
  private ended = new Map<string, number>();
  private retire(key: string) {
    this.ended.set(key, this.now() + 60000);
    if (this.ended.size > 128) this.ended.delete(this.ended.keys().next().value!);
  }
  private timer?: NodeJS.Timeout;
  private viewers = new Set<() => void>();
  constructor(private now: () => number = Date.now) {}
  private signal() {
    for (const done of [...this.viewers]) done();
  }
  clear() {
    if (!this.stage) return;
    clearTimeout(this.timer);
    this.retire(this.stage.key);
    this.stage = undefined;
    this.signal();
  }
  private current() {
    if (this.stage) {
      try {
        this.stage.owner?.check();
        if (this.stage.until <= this.now()) this.clear();
      } catch {
        this.clear();
      }
    }
    return this.stage;
  }
  retain(items: Visual[]) {
    const s = this.current();
    if (
      s &&
      (!items.some((v) => v.id === s.primary.id && v.project === s.primary.project) ||
        (s.second && !items.some((v) => v.id === s.second!.id && v.project === s.primary.project)))
    )
      this.clear();
  }
  read() {
    const s = this.current();
    return s ? { cursor: s.cursor, view: s.view } : { cursor: "idle" };
  }
  subscribe(done: () => void) {
    this.viewers.add(done);
    return () => this.viewers.delete(done);
  }
  async publish(
    raw: unknown,
    owner: Access | undefined,
    load: () => Promise<Visual[]>,
    check: (items: Visual[], project: string, view: View) => void,
  ) {
    const value = packet.safeParse(raw);
    if (!value.success) throw new LocalError(400, "Check the presentation controls.");
    const c = value.data;
    owner?.check();
    let active = this.current();
    if (c.type === "stop") {
      if (active?.key === c.key && active.owner?.id === owner?.id) this.clear();
      else if (active?.key !== c.key) this.retire(c.key);
      return { stopped: true };
    }
    let changed = false;
    if (c.type === "begin") {
      if ((this.ended.get(c.key) ?? -1) > this.now()) throw expired();
      if (active) throw new LocalError(409, "A screen is already presenting. End that presentation first.");
      const items = await load();
      owner?.check();
      const primary = items.find((v) => v.id === c.view.asset);
      if (!primary || this.current()) throw expired();
      check(items, primary.project, c.view);
      active = {
        key: c.key,
        owner,
        primary,
        second: items.find((v) => v.id === c.view.compare),
        view: c.view,
        n: 0,
        until: 0,
        cursor: randomUUID(),
      };
      this.stage = active;
      changed = true;
    } else {
      if (
        !active ||
        active.key !== c.key ||
        active.owner?.id !== owner?.id ||
        active.n >= c.n ||
        active.primary.id !== c.view.asset ||
        active.second?.id !== c.view.compare
      )
        throw expired();
      check(
        active.second ? [active.primary, active.second] : [active.primary],
        active.primary.project,
        c.view,
      );
      active.n = c.n;
      if (JSON.stringify(active.view) !== JSON.stringify(c.view)) {
        active.view = c.view;
        active.cursor = randomUUID();
        changed = true;
      }
    }
    active.until = this.now() + ttl;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.clear(), ttl);
    this.timer.unref();
    if (changed) this.signal();
    return { presenting: true };
  }
}
