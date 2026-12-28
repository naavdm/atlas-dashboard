import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  maxConnections,
  guardedWatch,
  baselineWatch,
  sourceProtocol,
  historyProtocol,
  summaryProtocol,
  sourceSummary,
  usageRow,
  type Connections,
  type Payload,
  type Connection,
} from "../shared/connections";
import { compactThreshold, packUsage } from "../shared/usage-wire";

// Each successful acquisition replaces its immutable, sanitized payload.
// Random references vanish with it and can never fetch data or grant access.
const tags = new WeakMap<Payload, string>();
const summaryTags = new WeakMap<Payload, string>();
const patches = new WeakMap<Payload, NonNullable<Connection["usagePatch"]>>();

// A single adjacent change can reuse exact rows from a client's last complete
// result. Store only a random tag and bounded numeric indices, never old rows.
// Missing a change, switching scope, or restarting always falls back to full.
export function trackUsage(previous: Payload | null | undefined, next: Payload) {
  if (!previous || previous === next || next.usage.length < compactThreshold) return;
  const from = tags.get(previous);
  if (!from) return;
  if (previous.usage === next.usage) {
    patches.set(next, { from });
    return;
  }
  const indices = new Map(previous.usage.map((row, i) => [row.id, i]));
  const order: number[] = [];
  let changes = 0;
  let sameOrder = previous.usage.length === next.usage.length;
  for (const row of next.usage) {
    const index = indices.get(row.id);
    if (index !== undefined && isDeepStrictEqual(previous.usage[index], row)) {
      indices.delete(row.id);
      if (index !== order.length) sameOrder = false;
      order.push(index);
    } else {
      if (++changes > next.usage.length / 2) return;
      sameOrder = false;
      order.push(-1);
    }
  }
  patches.set(next, sameOrder ? { from } : { from, order });
}

// A common one-row prepend otherwise sends nearly 50 KiB of consecutive
// indices. Use short runs only when smaller. Arbitrary permutations keep the
// exact legacy order and do not allocate an unbounded list of tiny runs.
function compactOrder(from: string, order: number[]): NonNullable<Connection["usagePatch"]> {
  const runs: [number, number][] = [];
  for (const index of order) {
    const last = runs.at(-1);
    if (last && (last[0] === -1 ? index === -1 : last[0] + last[1] === index)) last[1]++;
    else {
      if (runs.length >= 256 || (runs.length + 1) * 4 > order.length) return { from, order };
      runs.push([index, 1]);
    }
  }
  return { from, runs };
}

export function packSources(snapshot: Connections, watch: unknown): Connections {
  if (typeof watch !== "string") return snapshot;
  const guarded = watch.startsWith(guardedWatch);
  const header = guarded ? watch.slice(guardedWatch.length) : watch;
  const protocol = [sourceProtocol, summaryProtocol, historyProtocol].find((s) => header.startsWith(s));
  if (!protocol) return snapshot;
  const baseline = guarded && header.startsWith(baselineWatch, protocol.length);
  const offset = protocol.length + (baseline ? baselineWatch.length : 0);
  if (header.length > offset + 37 * maxConnections) return snapshot;
  const known = new Set(header.slice(offset).split("."));
  return {
    ...snapshot,
    sources: snapshot.sources.map((s) => {
      if (!baseline && s.counterBaseline) {
        s = { ...s };
        delete s.counterBaseline;
      }
      if (!guarded && s.configRevision) {
        s = { ...s };
        delete s.configRevision;
      }
      const summary = protocol === summaryProtocol;
      const output = summary ? sourceSummary(s) : s;
      if (!s.data || !s.config.enabled) return output;
      const references = summary && s.data.usage.length ? summaryTags : tags;
      let payloadTag = references.get(s.data);
      if (!payloadTag) {
        payloadTag = randomUUID();
        references.set(s.data, payloadTag);
      }
      if (known.has(payloadTag)) return { ...output, payloadTag, data: null };
      if (summary) return { ...output, payloadTag };
      const patch = patches.get(s.data);
      let usagePatch = patch && known.has(patch.from) ? patch : undefined;
      let usage = s.data.usage;
      if (usagePatch) {
        const { order } = usagePatch;
        usage = order ? usage.filter((_, i) => order[i] === -1) : [];
        if (order && protocol === historyProtocol) usagePatch = compactOrder(usagePatch.from, order);
      }
      if (protocol === historyProtocol && usage.length >= compactThreshold)
        return {
          ...s,
          payloadTag,
          usagePatch,
          usageTable: packUsage(usage, usageRow),
          data: { ...s.data, usage: [] },
        };
      if (!usagePatch) return { ...s, payloadTag };
      return { ...s, payloadTag, usagePatch, data: { ...s.data, usage } };
    }),
  };
}
