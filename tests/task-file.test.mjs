import { test } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";

const { parseTaskFile, taskFile } = await moduleAt("src/shared/task-file.ts");
const input =
  'title,project,description,minutes,due_date,time,labels,planned,stage,priority\r\n"Read, then check",Atlas,"Brief ""A""\nB",17,2027-01-19,10:22,read;test,2027-01-18,doing,urgent\r\n=1+2,Atlas,=1+2,,,,"=1+2",,,\r\n';
test("task CSV and JSON round trip checklists and schedules. CSV does not start cells with formula characters", () => {
  const { items } = parseTaskFile(input, []);
  assert.equal(items.length, 2);
  assert.equal(items[0].meta.description, 'Brief "A"\nB');
  assert.equal(items[0].meta.minutes, 17);
  assert.deepEqual(items[0].meta.tags, ["read", "test"]);
  assert.equal(items[0].meta.priority, "urgent");
  items[0].repeat = { unit: "week", every: 1, weekdays: [1, 6] };
  items[0].meta.checklist = [{ title: "Confirm receipt", done: false }];
  items[0].meta.tags = ["[customer]", "two;pieces"];
  items[0].project = "'quoted";
  for (const format of ["json", "csv"]) {
    const text = taskFile(items, format);
    if (format === "csv") {
      assert(text.includes('"\'=1+2"'));
      assert(!text.includes('"=1+2"'));
    }
    const result = parseTaskFile(text, []);
    assert.deepEqual(JSON.parse(JSON.stringify(result.items)), JSON.parse(JSON.stringify(items)));
    assert.equal(parseTaskFile(text, items).skipped, 2);
  }
  assert.equal(parseTaskFile(input, items).skipped, 1);
});
test("duplicate implicit IDs, structural errors and unsupported content", () => {
  assert.equal(parseTaskFile("title\nOne\none", []).skipped, 1);
  for (const text of [
    'title\n"Unclosed',
    "name\nx",
    "title,title\nx,y",
    "title,time\nA,11:00",
    "title,minutes\nA,-1",
    'title\n"a"b',
    "title\nx,extra",
    "title,due_date\nTest,2026-02-31",
    "title,repeat\nX,{}",
    "title\n" + "z".repeat(161),
    "title\n" + "a\n".repeat(2001),
  ])
    assert.throws(() => parseTaskFile(text, []));
});
test("file transfers are atomic, revision-gated and idempotent across restarts without hidden links", async (t) => {
  const { send, restart } = await isolated(t);
  const items = parseTaskFile(input, []).items;
  const req = { action: "transfer", items, requestId: randomUUID(), expectedRevision: 0 };
  const post = (body, status = 200) => send("task-transfer", body, status);
  await post({ ...req, items: [items[0], items[0]] }, 409);
  await post(
    { ...req, items: [{ ...items[0], follow: { fields: ["title"], sourceId: randomUUID() } }] },
    400,
  );
  await post({ ...req, items: [{ ...items[1], meta: { ...items[1].meta, depends: [randomUUID()] } }] }, 400);
  await post({ ...req, items: [{ ...items[0], completedAt: "2199-09-10T00:00:00.000Z" }] }, 400);
  await send("todos", req, 400);
  assert.equal((await send("todos")).items.length, 0);
  const saved = await post(req);
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.items[0].meta.depends, []);
  assert.equal(saved.items[0].meta.goal, null);
  await restart();
  assert.deepEqual(await post(req), saved);
  await post({ ...req, requestId: randomUUID(), expectedRevision: 1 }, 409);
  await post({ ...req, requestId: randomUUID(), items: parseTaskFile("title\nNew", []).items }, 409);
  assert.deepEqual(await send("todos"), saved);
});
test("id-less imports preserve distinct plans and work slots, while truly repeated rows merge", async () => {
  const raw =
    "title,project,scheduled_date,scheduled_start,scheduled_end,planned\nCourse,Orbit,2026-12-16,09:00,10:00,\nCourse,Orbit,2026-12-17,09:00,10:00,\nCourse,Orbit,2026-12-17,09:00,10:00,\nCourse,Orbit,,,,2026-12-18\nCourse,Orbit,,,,2026-12-19";
  const { items, skipped } = parseTaskFile(raw, []);
  assert.equal(skipped, 1);
  assert.equal(items.length, 4);
  const { workQueue } = await moduleAt("src/shared/project-work.ts");
  const schedule = items.map((t) => ({ ...t, meta: { ...t.meta, depends: [] } }));
  assert.equal(workQueue([...schedule].reverse(), schedule, "2026-12-16").next.id, items[0].id);
  const repeatCsv =
    'title,due_date,repeat\nPlan,2026-12-17,"{""unit"":""day"",""every"":1}"\nPlan,2026-12-17,"{""unit"":""day"",""every"":3}"';
  assert.equal(parseTaskFile(repeatCsv, []).items.length, 2);
});

test("owner may export without descriptions or copied source URLs, retaining the original", () => {
  const { items } = parseTaskFile(input, []);
  const privateLink = "https://issue.example.invalid/private/987";
  items[0].meta.description = privateLink;
  for (const kind of ["csv", "json"]) {
    const clean = taskFile(items, kind, { descriptions: false });
    assert(!clean.includes(privateLink));
    assert.equal(parseTaskFile(clean, []).items[0].meta.description, "");
    assert(taskFile(items, kind).includes(privateLink));
    assert.equal(items[0].meta.description, privateLink);
  }
});
