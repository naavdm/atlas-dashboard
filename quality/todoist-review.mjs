import { appendFileSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
const fixture = process.env.ATLAS_QA_TODOIST;
if (!fixture) throw Error("Isolated Todoist fixture missing");
const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(Date.now());
const item = {
  id: "6XGgmFVcrG5RRjVr",
  content: "Review release notes",
  project_id: "6XGgm6PHrGgMpCFX",
  user_id: "1234567",
  due: { date: day, is_recurring: false },
  updated_at: "2026-01-03T08:30:00Z",
  is_deleted: false,
  checked: false,
  completed_at: null,
  description: "not included",
  url: "https://other.invalid/private",
  priority: 3,
};
globalThis.fetch = async (raw, options) => {
  const u = new URL(raw);
  const stage = readFileSync(fixture, "utf8");
  appendFileSync(fixture + ".requests", options.method + " " + u.pathname + "\n");
  assert.equal(u.origin, "https://api.todoist.com");
  assert.equal(options.method, "GET");
  assert.equal(options.body, undefined);
  assert.equal(options.redirect, "error");
  assert.equal(options.headers.Authorization, "Bearer isolated-session");
  if (u.pathname === "/api/v1/projects")
    return Response.json({
      results: [{ id: item.project_id, name: "Aurora", is_shared: false, is_deleted: false }],
    });
  if (u.pathname === "/api/v1/tasks") {
    if (stage === "offline") return Response.json({ error: "private-response" }, { status: 503 });
    const row =
      stage === "moved"
        ? { ...item, section_id: "other" }
        : stage === "changed"
          ? { ...item, content: "A different title" }
          : item;
    return Response.json({ results: stage === "closed" || stage === "missing" ? [] : [row] });
  }
  if (u.pathname === "/api/v1/tasks/completed/by_completion_date") {
    const at = u.searchParams.get("until");
    return Response.json({
      items: stage === "closed" ? [{ ...item, checked: true, completed_at: at, updated_at: at }] : [],
    });
  }
  throw Error("Unexpected provider operation");
};
