import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { mkdir } from "node:fs/promises";
// Narrow compatibility database. The payload fields exist to catch accidental disclosure.
export async function makeOpenClaw(root) {
  const folder = join(root, ".openclaw", "state");
  await mkdir(folder, { recursive: true });
  const file = join(folder, "openclaw.sqlite");
  const db = new DatabaseSync(file);
  const ts = Date.now() - 3 * 3600000;
  try {
    db.exec(`CREATE TABLE cron_jobs (store_key TEXT,job_id TEXT,name TEXT,enabled INT,agent_id TEXT,
       schedule_kind TEXT,schedule_expr TEXT,schedule_tz TEXT,every_ms INT,next_run_at_ms INT,running_at_ms INT,
       last_run_at_ms INT,last_run_status TEXT,updated_at INT,payload_message TEXT);
      CREATE TABLE cron_run_logs(store_key TEXT,job_id TEXT,seq INT,ts INT,status TEXT,session_id TEXT,
       run_at_ms INT,duration_ms INT,model TEXT,provider TEXT,total_tokens INT,entry_json TEXT);`);
    db.prepare(
      `INSERT INTO cron_jobs VALUES ('private-store','private-id','Release checks',1,'Scout','every',NULL,NULL,3600000,?,NULL,?,'ok',?,'private prompt')`,
    ).run(ts + 14400000, ts, ts);
    const add = db.prepare(
      `INSERT INTO cron_run_logs VALUES ('private-store','private-id',?,?,?,'private-session',?,75000,'Code A','Local AI',?,'private output')`,
    );
    add.run(3, ts + 75000, "ok", ts, 581);
    add.run(2, ts - 3525000, "error", ts - 3600000, 332);
    add.run(1, ts - 7125000, "skipped", ts - 7200000, null);
  } finally {
    db.close();
  }
  return file;
}
