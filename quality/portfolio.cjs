const { run, expect, assert } = require("./harness.cjs");
const { randomUUID } = require("node:crypto");
run(async ({ p, post, ep, label, button, ready, restart, visit, shot }) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(Date.now());
  const day = (n) => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);
  const defs = [
    {
      name: "Library",
      target: day(10),
      tracking: { method: "weighted" },
      milestones: [
        { title: "Build", weight: 250, done: true },
        { title: "Publish", date: day(9), weight: 1, done: false },
      ],
    },
    { name: "Portal", target: day(7), tracking: { depends: ["Library"] } },
    { name: "Archive", target: day(-3), tracking: { status: "released" } },
    { name: "Feed", target: day(-2), tracking: { status: "blocked" } },
  ];
  for (const [i, row] of defs.entries()) {
    await post(ep("projects"), {
      requestId: randomUUID(),
      previous: null,
      action: "saveProject",
      expectedRevision: i,
      project: {
        repository: "",
        links: [],
        cover: null,
        milestones: [],
        color: ["mint", "iris", "ocean", "sunset"][i],
        release: row.name + " v1",
        ...row,
      },
    });
  }
  await visit("/#projects");
  const cards = p.locator("button.portfolio-line");
  await button("Gallery").click();
  await expect(p.locator(".st-cover-btn")).toHaveCount(4);
  await button("Overview").click();
  await expect(cards).toHaveCount(4);
  await expect(button("Track Library")).toContainText("99%");
  await expect(button("Track Archive")).not.toContainText("Late");
  await expect(button("Track Feed")).toContainText("Late");
  await expect(p.getByText("1 timing conflict", { exact: true })).toBeVisible();
  await shot("attention");
  await label("Sort projects").selectOption("target");
  await expect(cards.nth(1)).toHaveAttribute("aria-label", "Track Feed");
  await label("Filter projects").selectOption("attention");
  await expect(cards).toHaveCount(2);
  await label("Search projects").fill("portal");
  await expect(cards).toHaveCount(1);
  await expect(p.getByText("1 timing conflict", { exact: true })).toBeVisible();
  await label("Filter projects").selectOption("released");
  await button("Clear filters").click();
  await expect(cards).toHaveCount(4);
  await label("Filter projects").selectOption("open");
  await expect(cards).toHaveCount(3);
  await button("Roadmap").click();
  await expect(p.locator(".st-road")).toHaveCount(3);
  await button("Overview").click();
  await p.setViewportSize({ width: 320, height: 640 });
  assert(
    await p.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector("main").scrollWidth <= document.querySelector("main").clientWidth + 1,
    ),
  );
  await p.getByText("1 timing conflict", { exact: true }).click();
  await expect(p.getByRole("heading", { level: 1 })).toHaveText("Portal");
  await button("All projects").click();
  await button("Track Library").click();
  const publish = p.getByRole("checkbox", { name: /Publish/ });
  await publish.click();
  await expect(publish).toBeChecked();
  await expect(p.getByText("100%", { exact: true }).first()).toBeVisible();
  await restart();
  await p.reload();
  await ready();
  await button("All projects").click();
  await label("Filter projects").selectOption("attention");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toHaveAttribute("aria-label", "Track Feed");
  console.log(
    "Portfolio sorting, dependencies, filtered risks, correct rounding, released targets, narrow layout and restart passed",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
