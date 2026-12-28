import { test } from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { searchEntries, searchIndex, actions } = await moduleAt("src/studio/search.ts");
const pages = ["calendar", "tasks", "notes", "projects", "settings"].map((id) => ({
  title: id.toUpperCase(),
  id,
}));
const todos = {
  projects: [
    {
      name: "Orbiter",
      release: "First edition",
      category: "Research",
      repository: "Acme/orbital-calculations",
      milestones: [{ title: "Confirm injection", date: "2026-02-01" }],
    },
  ],
  items: Array.from({ length: 92 }, (_, i) => ({
    id: "row-" + i,
    title: "Analysis " + i,
    project: "Orbiter",
  })),
};
const plan = {
  notes: [
    { data: { title: "Résumé", id: "letter", body: "Revise the observatory report", project: "Orbiter" } },
  ],
};
const index = searchIndex(pages, todos, plan, undefined, {
  items: [{ id: "a", title: "Navigation freeze", dueDate: "2026-05-01" }],
});
const find = (q, scope) => searchEntries(index, q, scope).rows;
test("Opening search shows only navigation. Categories reveal matching records and all pages of results", () => {
  assert.deepEqual(
    find("").map((r) => r.id),
    pages.map((p) => p.id),
  );
  assert.equal(find("", "tasks").length, 92);
  assert.equal(find("analysis").length, 92);
  assert.equal(find("Analysis 5")[0].detail, "row-5");
  assert.equal(find("analysis", "calendar").length, 0);
  assert.equal(find("tasks", "page").length, 1);
  assert.equal(find("orbital-calculations", "projects")[0].title, "Orbiter");
  assert.equal(find("navigation", "calendar")[0].detail, "2026-05-01");
  assert.equal(find("Confirm 2026-02", "projects")[0].kind, "Milestone");
  assert.equal(find("resume", "notes")[0].detail, "letter");
  assert.equal(find("observatory orbiter")[0].hint, "Orbiter");
  assert.equal(find("observatory orbiter")[0].title, "Résumé");
  assert.equal(find("backup")[0].detail, "backups");
});
test("Commands are explicit, and the task and note shortcuts preserve case, punctuation and intent", () => {
  assert.equal(find(">").length, actions.length);
  assert.equal(find("", "action").length, actions.length);
  assert.equal(find(">Plan")[0].detail, "day");
  assert.deepEqual(
    find(">AI").map((r) => r.detail),
    ["assistant", "quota"],
  );
  assert.equal(find("guided", "action")[0].detail, "guided");
  assert.equal(
    find("Plan my day").some((r) => r.id === "action"),
    false,
  );
  for (const term of [">Task Do  A/B  tomorrow", " > task   Do  A/B  tomorrow  ", "TASK Do  A/B  tomorrow"]) {
    const { draft, rows } = searchEntries(index, term, "action");
    assert.equal(draft, "Do  A/B  tomorrow");
    assert.equal(rows[0].detail, "task");
    assert.equal(rows.length, 1);
  }
  assert.equal(searchEntries(index, " >Note 組織", "tasks").draft, "組織");
  assert.equal(searchEntries(index, "note Draft", "notes").draft, "note Draft");
  assert.equal(find(">", "goals")[0].kind, "Action");
});
test("A replacement snapshot drops old search results, including cached private text", () => {
  const replace = searchIndex(
    pages,
    { ...todos, items: [] },
    { notes: [{ data: { title: "Other", id: "letter", body: "New text" } }] },
  );
  assert.equal(find("observatory")[0].kind, "Note");
  assert.equal(searchEntries(replace, "observatory").rows.length, 0);
  assert.equal(searchEntries(replace, "New text").rows[0].title, "Other");
});
