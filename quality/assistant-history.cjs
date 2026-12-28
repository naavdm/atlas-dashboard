const { DatabaseSync } = require("node:sqlite");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");
// A small, synthetic projection of a desktop turn index, never a user's database.
function history(dir, thread) {
  const file = join(dir, "thread_history_1.sqlite");
  const init = new DatabaseSync(file);
  init.exec(`CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT,status TEXT,first_user_item_id TEXT,final_agent_item_id TEXT,completed_at INTEGER,rollout_ordinal INTEGER,PRIMARY KEY(thread_id,turn_id));
 CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,item_id TEXT,item_type TEXT,item_json TEXT,rollout_ordinal INTEGER);`);
  init.close();
  return (
    ordinal,
    {
      client = randomUUID(),
      prompt = "Review design",
      answer = "Saved reply",
      status = "completed",
      turn = randomUUID(),
      phase = "final_answer",
      tools = true,
    } = {},
  ) => {
    const db = new DatabaseSync(file);
    try {
      db.exec("BEGIN");
      db.prepare("DELETE FROM thread_items WHERE thread_id=? AND turn_id=?").run(thread, turn);
      db.prepare("INSERT OR REPLACE INTO thread_turns VALUES(?,?,?,?,?,?,?)").run(
        thread,
        turn,
        status,
        "start",
        "end",
        status === "completed" ? 1735690200 : null,
        ordinal,
      );
      const add = (id, type, extra, n) =>
        db
          .prepare("INSERT INTO thread_items VALUES(?,?,?,?,?,?)")
          .run(thread, turn, id, type, JSON.stringify({ id, type, ...extra }), n);
      add(
        "start",
        "userMessage",
        { clientId: client, content: [{ type: "text", text: prompt, text_elements: [] }] },
        1,
      );
      add("hidden", "reasoning", { text: "internal reasoning" }, 2);
      if (tools) add("tool", "commandExecution", { command: "private command" }, 3);
      if (status === "completed") add("end", "agentMessage", { text: answer, phase }, 4);
      db.exec("COMMIT");
      return turn;
    } finally {
      db.close();
    }
  };
}
module.exports = { history };
