const { run, assert, expect } = require("./harness.cjs");
const { randomUUID } = require("node:crypto");
run(async ({ p, post, ep, label, button, ready, restart, visit, shot }) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(Date.now());
  const day = (n) => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);
  for (const [i, name] of ["SDK", "Website", "Documentation"].entries()) {
    const project = {
      name,
      release: "v1",
      tracking: { method: "weighted", start: day(i * 5 - 3) },
      color: ["mint", "iris", "ocean"][i],
      target: day(14 + i * 10),
      repository: "",
      links: [],
      cover: null,
      milestones: [
        { title: "Beta", date: day(7 + i * 10), done: i === 2 },
        { title: "QA", date: day(13 + i * 10), done: i === 2 },
      ],
    };
    await post(ep("projects"), {
      requestId: randomUUID(),
      expectedRevision: i,
      project,
      previous: null,
      action: "saveProject",
    });
  }
  await visit("/#projects");
  await button("Track Website").click();
  await button("Edit project").click();
  await p.getByText("Project dependencies · 0").click();
  await label("SDK").check();
  await button("Save project").click();
  await p.getByText(/Timing conflict/).waitFor();
  await button("All projects").click();
  await button("Roadmap").click();
  await expect(p.locator(".st-road")).toHaveCount(3);
  await shot("roadmap");
  await label("Open only").check();
  await expect(p.locator(".st-road")).toHaveCount(2);
  await label("Roadmap period").selectOption("30");
  await p.setViewportSize({ width: 320, height: 650 });
  await shot("roadmap-sm");
  assert(
    await p.evaluate(
      () =>
        document.documentElement.scrollWidth <= 320 &&
        Array.from(document.querySelectorAll(".st-road,.st-road-axis")).every(
          (x) => x.scrollWidth <= x.clientWidth + 2,
        ),
    ),
  );
  await button("Track SDK").click();
  await p.getByText("Required by", { exact: true }).waitFor();
  await p.getByRole("checkbox", { name: /Beta/ }).click();
  await expect(p.getByRole("checkbox", { name: /Beta/ })).toBeChecked();
  await expect(p.getByText("50%", { exact: true }).first()).toBeVisible();
  await p.getByRole("checkbox", { name: /QA/ }).click();
  await expect(p.getByRole("checkbox", { name: /QA/ })).toBeChecked();
  await p.getByText("100%", { exact: true }).first().waitFor();
  await restart();
  await p.reload();
  await ready();
  await button("All projects").click();
  await button("Track Website").click();
  await p.getByText(/Cleared ·/).waitFor();
  await p.getByText("Project activity", { exact: true }).waitFor();
  console.log(
    "Roadmap, filtering, 320px, date conflicts, dependent projects, release clearance and project timeline verified",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
