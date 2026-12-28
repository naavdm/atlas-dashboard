const { randomUUID: id } = require("node:crypto");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
module.exports = async function forecastProfile({ get, ep, root, companyId, start, stop }) {
  const now = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });
  const day = (n) => new Date(Date.parse(now) + n * 86400000).toISOString().slice(0, 10);
  const weekdays = Array.from({ length: 18 }, (_, i) => day(i + 1)).filter(
    (d) => ![0, 6].includes(new Date(d).getUTCDay()),
  );
  const todos = await get(ep("todos")),
    planner = await get(ep("planner"));
  Object.assign(todos, { audit: [], version: 1, revision: 1 });
  const at = (n) => day(-n) + "T10:00:00.000Z";
  const make = (title, minutes, completed = 0) => {
    const task = {
      id: id(),
      title,
      dueDate: null,
      project: "Orbit",
      createdAt: at(12),
      completedAt: completed ? at(completed) : null,
      meta: { minutes },
    };
    todos.items.push(task);
    return task.id;
  };
  const time = (taskId, n, minutes) => {
    planner.time.push({
      created: at(n),
      modified: at(n),
      data: { id: id(), title: "Build", project: "Orbit", kind: "manual", minutes, taskId, at: at(n) },
    });
  };
  for (const [i, m] of [60, 75, 90].entries()) time(make("Early test " + i, 60, i + 2), i + 2, m);
  const task = make("Verify offline recovery", 300);
  time(task, 1, 60);
  const stage = (title, ids, i, mode = "automatic") => ({
    title,
    done: false,
    date: weekdays[i],
    work: { mode, ids },
  });
  todos.projects = [
    {
      name: "Orbit",
      id: id(),
      release: "Desktop beta",
      target: weekdays[2],
      color: "mint",
      cover: null,
      repository: "",
      links: [],
      tracking: { start: weekdays[0], method: "weighted" },
      milestones: [
        stage("Storage and recovery", [task, make("Migrate saved projects", 120)], 0),
        stage("Desktop builds", [make("Validate Linux installer", 240), make("Sign Windows build", 360)], 1),
        stage(
          "Release review",
          [make("Run release checks", 360), make("Prepare launch notes", 120)],
          3,
          "review",
        ),
      ],
    },
  ];
  for (const [i, h] of [2, 3, 1, 2].entries())
    planner.events.push({
      created: at(2),
      modified: at(2),
      data: {
        id: id(),
        title: "Private meeting",
        day: weekdays[i],
        project: "",
        color: "mint",
        from: "10:00",
        until: 10 + h + ":00",
        repeat: null,
        ends: null,
        location: "",
      },
    });
  await stop();
  for (const [name, value] of Object.entries({ todos, planner }))
    writeFileSync(join(root, companyId, name + ".json"), JSON.stringify(value));
  await start();
  const before = await get(ep("todos")),
    ledger = await get(ep("planner"));
  return { before, ledger, weekdays };
};
