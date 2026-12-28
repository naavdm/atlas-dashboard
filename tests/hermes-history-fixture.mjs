import { DatabaseSync } from "node:sqlite";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function makeHermesHistory(root) {
  const folder = join(root, ".hermes", "cron");
  const file = join(folder, "executions.db");
  const clock = Date.now() - 3_600_000;
  const stamp = (delta) => new Date(clock + delta).toISOString();
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(root, ".hermes", "gateway_state.json"),
    JSON.stringify({
      gateway_state: "running",
      active_agents: 1,
      updated_at: stamp(0),
      metadata: "never-send",
    }),
  );
  await writeFile(
    join(folder, "jobs.json"),
    JSON.stringify({
      jobs: [
        {
          id: "never-send",
          name: "Daily checks",
          schedule: { display: "Daily" },
          last_status: "delivery_failed",
          last_run_at: stamp(500),
          next_run_at: stamp(86_400_000),
          prompt: "never-send",
          last_delivery_error: "never-send",
        },
        {
          id: "paused",
          name: "Dormant",
          enabled: false,
          state: "paused",
          last_status: "error",
          last_run_at: stamp(-1000),
        },
        {
          id: "bad",
          name: "Before dispatch",
          last_status: "blocked_config",
          last_run_at: stamp(-2000),
          last_error: "never-send",
        },
        { id: "done", name: "One time", state: "completed", last_status: "ok", last_run_at: stamp(-3000) },
        { id: "active", name: "Working", state: "scheduled", last_status: "ok", last_run_at: stamp(-4000) },
      ],
    }),
  );
  const db = new DatabaseSync(file);
  try {
    db.exec("CREATE TABLE executions(job_id, started_at, finished_at, status, delivery_outcome, error)");
    const add = db.prepare("INSERT INTO executions VALUES (?,?,?,?,?,'never-send')");
    add.run("never-send", stamp(-35_000), stamp(0), "completed", "failed");
    add.run("never-send", stamp(-125_000), stamp(-100_000), "failed", null);
    add.run("never-send", null, stamp(-150_000), "missed", null);
    add.run("never-send", stamp(-198_000), stamp(-200_000), "cancelled", null);
    add.run("never-send", null, stamp(-250_000), "unknown", null);
    add.run("active", stamp(-1000), null, "running", null);
    add.run("unknown", stamp(-1000), stamp(0), "failed", "failed");
    add.run("never-send", stamp(-1000), "bad-date", "completed", null);
  } finally {
    db.close();
  }
  return file;
}
