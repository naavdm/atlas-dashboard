const { DatabaseSync } = require("node:sqlite");
const { mkdir, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");

function events(thread, message, at = 1735690200, turn = randomUUID()) {
  const logged = (item) => ({ type: "item_completed", turn_id: turn, thread_id: thread, item });
  return (
    [
      { type: "task_started", turn_id: turn },
      logged({ type: "Reasoning", raw_content: "unrelated hidden text" }),
      logged({
        type: "CommandExecution",
        status: "completed",
        command: "private command",
        aggregated_output: "private result",
      }),
      logged({
        type: "AgentMessage",
        phase: "commentary",
        content: [{ type: "Text", text: "temporary remark" }],
      }),
      logged({ type: "AgentMessage", phase: "final_answer", content: [{ type: "Text", text: message }] }),
      { type: "task_complete", turn_id: turn, last_agent_message: message, completed_at: at },
    ]
      .map((payload) => JSON.stringify({ type: "event_msg", payload }))
      .join("\n") + "\n"
  );
}

async function sample(
  home,
  project,
  title = "Design review",
  answer = "Navigation is ready for review.",
  at,
) {
  const dir = join(home, ".local", "share", "chatgpt-desktop-account");
  const folder = join(dir, "sessions", "2025", "01", "01");
  await mkdir(folder, { recursive: true });
  const thread = randomUUID(),
    cwd = join(home, "studio");
  const log = join(folder, "rollout-2025-01-01T00-00-00-" + thread + ".jsonl");
  const dbfile = join(dir, "state_5.sqlite");
  const db = new DatabaseSync(dbfile);
  try {
    db.exec(
      "CREATE TABLE IF NOT EXISTS threads(id TEXT PRIMARY KEY, name TEXT, cwd TEXT, archived INTEGER, rollout_path TEXT)",
    );
    db.prepare("INSERT INTO threads VALUES(?,?,?,0,?)").run(thread, title, cwd, log);
  } finally {
    db.close();
  }
  await writeFile(log, events(thread, answer, at));
  return { link: { project, thread, title, cwd }, dir, log, dbfile };
}
module.exports = { events, sample };
