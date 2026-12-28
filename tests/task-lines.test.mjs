import { test } from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { taskLines, reviewedTasks } = await moduleAt("src/shared/task-lines.ts");
const options = {
  project: "Orbit",
  existing: [
    { title: "Cafe\u0301 menu", project: "orbit", completedAt: null },
    { title: "Ship draft", project: "Other", completedAt: null },
    { title: "Proof", project: "Orbit", completedAt: "2026-01-03T00:00:00Z" },
  ],
  draft: ["Verify UTC"],
};
test("Task list review accepts common markers, strips checkboxes, and keeps only open work without matching duplicates", () => {
  const text = [
    "---",
    "author: somebody",
    "---",
    "# Tasks",
    "- [ ] Ship draft",
    "[x] Completed",
    "• Café menu",
    "  2) Proof",
    "✅ Already checked",
    "  [ ] Doc review",
    "- verify   UTC",
    "☑ More checked",
    "* [X] Landed",
    "› Debate",
    "✓ Done",
    "☐ Doc review",
    "12. Write new tests",
    "~~~",
    "- [ ] ignore in block",
    "~~~",
    "    code",
    "<!-- hidden -->",
    "<script>inert</script>",
  ].join("\r\n");
  assert.deepEqual(taskLines(text, options), {
    titles: ["Ship draft", "Proof", "Doc review", "› Debate", "Write new tests", "<script>inert</script>"],
    checked: 5,
    invalid: 0,
    duplicates: 3,
  });
  assert.equal(taskLines(text, { ...options, setup: true }).invalid, 1);
});
test("A list has strict size, title, credential and count limits with no silent truncation", () => {
  assert.throws(() => taskLines("a".repeat(40001), options), /40,000/);
  assert.throws(
    () => taskLines(Array.from({ length: 201 }, (_, i) => "Item " + i).join("\n"), options),
    /200 tasks/,
  );
  assert.throws(() => taskLines("Safe title\n- password: dummy-text-without-real-key", options), /secret/);
  assert.throws(
    () => taskLines("Write a post", { ...options, project: "Bearer fake-label-marker" }),
    /secret/,
  );
  const x = taskLines("Test\n" + "a".repeat(161) + "\nWelcome \u202eHi\nhttps://example.org", {
    ...options,
    setup: true,
  });
  assert.equal(x.invalid, 3);
  assert.deepEqual(x.titles, ["Test"]);
});
test("Reviewed titles become independent native tasks with planned and due dates kept separate", () => {
  const when = "2026-12-17T00:00:00.000Z";
  const tasks = reviewedTasks(["First", "Second"], "Atlas", "2026-12-17", when);
  assert.notEqual(tasks[0].id, tasks[1].id);
  for (const t of tasks) {
    assert.equal(t.createdAt, when);
    assert.equal(t.project, "Atlas");
    assert.equal(t.meta.planned, "2026-12-17");
    assert.equal(t.completedAt, null);
    assert.equal(t.dueDate, null);
  }
  assert.equal(reviewedTasks(["Example"], "", null, when)[0].meta.planned, null);
});
