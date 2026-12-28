// Opt-in benchmark. Uses synthetic session data in a new temporary directory only.
// After npm run build, run node quality/usage-scale.mjs from the repository root.
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { randomUUID } from "node:crypto";
import { strict as assert } from "node:assert";
import { moduleAt } from "../tests/modules.mjs";

const { readings, groupBy, summarize } = await moduleAt("src/shared/analytics.ts");
const { manifest, mergeLogs } = await moduleAt("src/integrations/usage-index.ts");
const root = await mkdtemp(join(tmpdir(), "atlas-scale-test-"));
const config = { id: randomUUID(), source: "claude", label: "Test", target: "", enabled: true, minutes: 5 };
function read(index) {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const worker = new Worker(new URL("../dist/local-worker.mjs", import.meta.url), {
      env: {},
      workerData: { root, config, index: { logs: manifest(index), scanKey: index?.scanKey } },
      resourceLimits: { maxOldGenerationSizeMb: 224 },
    });
    worker.once("error", reject);
    worker.once("message", (out) => {
      try {
        const snapshot = mergeLogs(out.scan, index);
        resolve({ index: snapshot, data: snapshot.payload, ms: Math.round(performance.now() - start) });
      } catch (error) {
        reject(error);
      }
    });
    worker.once("exit", () => reject(Error("Unexpected worker exit")));
  });
}
try {
  const size = 10000;
  let bytes = 0;
  for (let project = 0; project < 10; project++) {
    const dir = join(root, ".claude", "projects", "test" + project);
    await mkdir(dir, { recursive: true });
    for (let f = 0; f < 10; f++) {
      const sessionId = randomUUID();
      const log =
        Array.from({ length: 100 }, (_, i) =>
          JSON.stringify({
            type: "assistant",
            sessionId,
            timestamp: new Date(Date.UTC(2025, f, project + 1, 5, i)).toISOString(),
            cwd: "/synthetic/project" + project,
            message: {
              role: "assistant",
              id: randomUUID(),
              model: "test-model",
              content: "x".repeat(8192),
              usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 20 },
            },
          }),
        ).join("\n") + "\n";
      bytes += Buffer.byteLength(log);
      await writeFile(join(dir, f + ".jsonl"), log);
    }
  }
  const times = [];
  let previous, result;
  for (let i = 0; i < 5; i++) {
    result = await read(previous);
    assert.equal(result.data?.usage.length, size);
    previous = result.index;
    times.push(result.ms);
  }
  const derived = [];
  for (let i = 0; i < 6; i++) {
    const start = performance.now();
    const rows = readings(undefined, { sources: [{ config, data: result.data }] }, "Europe/Amsterdam");
    assert.equal(groupBy(rows, "project", "total").length, 10);
    assert.equal(summarize(rows).tokens, 130 * size);
    derived.push(Math.round(performance.now() - start));
  }
  const median = (list) => {
    const ordered = list.slice().sort((a, b) => a - b);
    const i = Math.floor(list.length / 2);
    return list.length % 2 ? ordered[i] : (ordered[i] + ordered[i - 1]) / 2;
  };
  console.log({
    size,
    bytes,
    coldWorkerMs: times[0],
    medianWarmWorkerMs: median(times.slice(1)),
    times,
    medianDerivedMs: median(derived),
    derived,
    indexed: result.data.coverage,
  });
} finally {
  await rm(root, { force: true, recursive: true });
}
