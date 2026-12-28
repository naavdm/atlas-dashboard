import test from "node:test";
import assert from "node:assert/strict";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { moduleAt } from "./modules.mjs";

const { primeUsage, sourceKey, sharedReadings, newPlanner } = await moduleAt("tests/usage-prime-entry.ts");
const id = "test-workspace",
  timeZone = "Europe/Amsterdam";
const local = ["atlas-home", "planner", id],
  tasks = ["atlas-home", "todos", id];
function workspace(t) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { structuralSharing: false, gcTime: Infinity, staleTime: Infinity, retry: false },
    },
  });
  const enable = (data, history = true, enabled = true, company = id) => {
    const key = sourceKey(company, history);
    client.setQueryData(key, data);
    const observer = new QueryObserver(client, {
      queryKey: key,
      enabled,
      queryFn: async () => assert.fail("Unexpected fetch"),
    });
    const stop = observer.subscribe(() => {});
    t.after(stop);
    return stop;
  };
  return { client, id, timeZone, enable };
}
const at = "2024-01-03T23:15:00.000Z";
const row = (i) => ({
  id: "test-" + i,
  at,
  provider: "Local",
  model: "Test",
  project: "",
  agent: "",
  session: "sample-" + i,
  input: 2,
  output: 8,
  cacheRead: 2,
  cacheWrite: 4,
  reasoning: 1,
  cost: null,
  kind: "unknown",
});
function manual(n) {
  return {
    ...newPlanner(),
    usage: Array.from({ length: n }, (_, i) => ({ created: at, modified: at, data: row(i) })),
  };
}
function source(n) {
  return {
    sources: [
      {
        config: { id: "local-stream", source: "claude", enabled: true, label: "File" },
        data: {
          jobs: [],
          usage: Array.from({ length: n }, (_, i) => ({ ...row(i + n + 20000), total: 16 })),
        },
      },
    ],
  };
}
// One access documents a real calculation. A subsequent synchronous render
// should reuse it without opening the record again.
function probe(entry) {
  let reads = 0;
  const provider = entry.provider;
  Object.defineProperty(entry, "provider", {
    enumerable: true,
    get() {
      ++reads;
      return provider;
    },
  });
  return () => reads;
}
function verify(plan, data, reads, projects) {
  const before = reads();
  assert.ok(before > 0);
  const rows = sharedReadings(plan, data, timeZone, projects);
  assert.equal(reads(), before, "the render should not repeat a large calculation");
  assert.equal(rows.length, (plan?.usage.length ?? 0) + (data?.sources[0]?.data.usage.length ?? 0));
  assert.equal(rows[0].day, "2024-01-04");
  return rows;
}

test("summary-only, disabled, closed and other workspaces cannot prime this plan", async (t) => {
  const w = workspace(t);
  const planner = manual(640),
    reads = probe(planner.usage[0].data);
  const records = source(700);
  w.enable(records)();
  await primeUsage(w, { planner });
  w.enable(records, false);
  w.enable(records, true, false);
  w.enable(records, true, true, "different");
  const count = w.client.getQueryCache().getAll().length;
  await primeUsage(w, { planner });
  const remote = probe(records.sources[0].data.usage[0]);
  await primeUsage(w, { sources: records });
  assert.equal(remote(), 0);
  assert.equal(reads(), 0);
  assert.equal(w.client.getQueryCache().getAll().length, count);
  assert.equal(w.client.getQueryData(local), undefined);
});

test("manual history primes without a live source and skips small snapshots", async (t) => {
  const w = workspace(t),
    data = { sources: [] };
  w.enable(data);
  const small = manual(511),
    mini = probe(small.usage[0].data);
  await primeUsage(w, { planner: small });
  assert.equal(mini(), 0);
  const planner = manual(512),
    reads = probe(planner.usage[0].data);
  await primeUsage(w, { planner });
  const rows = verify(planner, data, reads);
  assert.equal(rows[0].total, 16);
  assert.equal(rows[0].hour, 0);
  assert.equal(rows[0].session, "sample-0");
});

test("the combined size matters in either arrival order and after late project mapping", async (t) => {
  const w = workspace(t),
    data = source(210),
    planner = manual(340);
  const reads = probe(planner.usage[0].data);
  w.enable(data);
  await primeUsage(w, { planner });
  const rows = verify(planner, data, reads);
  w.client.setQueryData(local, planner);
  const revised = source(220);
  await primeUsage(w, { sources: revised });
  assert.notEqual(verify(planner, revised, reads), rows);
  w.client.setQueryData(sourceKey(id, true), revised);
  const next = manual(340);
  const during = probe(next.usage[0].data);
  const current = primeUsage(w, { planner: next });
  const todos = { projects: [] };
  w.client.setQueryData(tasks, todos);
  await current;
  verify(next, revised, during, todos.projects);
  w.client.setQueryData(local, next);
  const changed = { projects: [] };
  await primeUsage(w, { todos: changed });
  verify(next, revised, during, changed.projects);
});

test("source-first snapshots respect cancellation, correction and disconnect", async (t) => {
  const w = workspace(t),
    data = source(530);
  const reads = probe(data.sources[0].data.usage[0]);
  w.enable({ sources: [] });
  await assert.rejects(primeUsage(w, { sources: data }, AbortSignal.abort()), { name: "AbortError" });
  assert.equal(reads(), 0);
  await primeUsage(w, { sources: data });
  verify(undefined, data, reads);
  const corrected = source(530);
  corrected.sources[0].data.usage[0].total = 73;
  await primeUsage(w, { sources: corrected });
  assert.equal(sharedReadings(undefined, corrected, timeZone)[0].total, 73);
  const disconnected = { sources: [] };
  await primeUsage(w, { sources: disconnected });
  assert.equal(sharedReadings(undefined, disconnected, timeZone).length, 0);
});

test("long reads yield to ordinary timers as well as native browser continuations", async (t) => {
  const { responsive } = await moduleAt("src/shared/usage-steps.ts");
  let time = 0,
    continuations = 0,
    ready = false;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "scheduler");
  Object.defineProperty(globalThis, "scheduler", {
    configurable: true,
    value: {
      async yield() {
        continuations++;
      },
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "scheduler", previous);
    else delete globalThis.scheduler;
  });
  t.mock.method(performance, "now", () => time);
  const queued = setTimeout(() => {
    ready = true;
  }, 0);
  t.after(() => clearTimeout(queued));
  function* read() {
    for (let i = 0; i < 10; i++) {
      time += 11;
      yield;
      if (i === 4) assert.ok(ready, "already queued work must run before the last batch");
    }
    return "complete";
  }
  assert.equal(await responsive(read()), "complete");
  assert.ok(continuations > 0 && continuations < 10);
});
