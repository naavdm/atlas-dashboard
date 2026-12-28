import { widgets, type Widget } from "./home-layout";

export const categories = [
  "Planning",
  "Focus & time",
  "Projects & code",
  "AI & agents",
  "System & cloud",
  "Personal",
  "Custom",
] as const;
export type Category = (typeof categories)[number];
export type Visual =
  | "twin"
  | "line"
  | "tasks"
  | "projects"
  | "agenda"
  | "timer"
  | "bars"
  | "ring"
  | "status"
  | "note"
  | "clock"
  | "heat"
  | "meters"
  | "timeline"
  | "chips"
  | "forecast"
  | "builder";

// Order doubles as the browse order. Adding a widget requires a category,
// a lightweight layout illustration and search vocabulary at compile time.
export const directory = {
  twin: ["Personal", "twin", "health fitness garmin watch heart rate body battery wearable sleep stress"],
  quota: ["AI & agents", "line", "tokens reset limits codex openai claude anthropic"],
  todos: ["Planning", "tasks", "todo to-do checklist tasks priorities today"],
  projects: ["Projects & code", "projects", "github portfolio milestones release progress"],
  calendar: ["Planning", "agenda", "agenda meetings schedule outlook google ics events"],
  focus: ["Focus & time", "timer", "pomodoro timer deep work productivity countdown"],
  status: ["System & cloud", "status", "cpu ram storage integrations local host"],
  usage: ["AI & agents", "bars", "tokens consumption analytics cost codex claude hermes models"],
  habits: ["Planning", "tasks", "habits recurring streak daily check in checkins"],
  clock: ["Focus & time", "clock", "local timezone date"],
  insight: ["Personal", "note", "facts trends comparisons productivity recap"],
  goalGauge: ["Planning", "ring", "goals target pinned gauge"],
  briefing: ["Planning", "agenda", "agenda plan today tomorrow overdue deadlines"],
  focusQueue: ["Planning", "tasks", "tasks priorities blocked next to-do"],
  deadline: ["Planning", "ring", "countdown due date late target"],
  notes: ["Planning", "timeline", "notes writing pinned"],
  note: ["Planning", "note", "notepad writing sticky scratchpad"],
  distribution: ["Planning", "meters", "tasks workload projects minutes"],
  year: ["Focus & time", "ring", "day number calendar progress annual gauge"],
  week: ["Focus & time", "meters", "time log hours weekly goal"],
  zones: ["Focus & time", "timeline", "time zones cities timezone international"],
  stopwatch: ["Focus & time", "timer", "timer tracking elapsed duration"],
  focusStats: ["Focus & time", "bars", "pomodoro analytics sessions time tracking"],
  output: ["Focus & time", "bars", "tasks completed productivity week hours routines"],
  trajectory: ["Projects & code", "meters", "goal trajectory release readiness project progress blockers"],
  builds: ["Projects & code", "status", "github actions workflow ci cd pipeline deployment tags"],
  reviews: ["Projects & code", "timeline", "github gitlab pr pull merge requests issues ticket"],
  milestones: ["Projects & code", "tasks", "releases project targets deadlines"],
  commits: ["Projects & code", "timeline", "git commits repositories repo history"],
  activity: ["Projects & code", "timeline", "events feed recent workspace history"],
  agents: ["AI & agents", "status", "hermes agents gateway profiles"],
  automationGauge: ["AI & agents", "ring", "hermes cron jobs schedules gauge"],
  jobs: ["AI & agents", "timeline", "hermes automation scheduled cron runs"],
  budget: ["AI & agents", "meters", "tokens costs spending money billing monthly"],
  resources: ["System & cloud", "meters", "ram cpu host processor disk"],
  network: ["System & cloud", "status", "internet ethernet wifi adapters"],
  uptime: ["System & cloud", "heat", "availability downtime uptime history websites"],
  docker: ["System & cloud", "status", "containers engine services"],
  serverMonitor: ["System & cloud", "status", "server monitoring scrape"],
  services: ["System & cloud", "status", "uptime https sites health checks connections errors"],
  backups: ["System & cloud", "timeline", "restore recovery backup copies"],
  storage: ["System & cloud", "meters", "drive free storage local disk"],
  cloudStorage: ["System & cloud", "meters", "onedrive google drive dropbox space"],
  weather: ["Personal", "forecast", "forecast temperature conditions rain"],
  health: ["Personal", "line", "fitness wearable garmin heart rate metrics body battery stress"],
  sleep: ["Personal", "bars", "recovery garmin health rest nighttime"],
  counters: ["Personal", "meters", "measurements targets tally"],
  bookmarks: ["Personal", "chips", "saved links bookmarks urls favorites"],
  custom: ["Custom", "meters", "workday code source customwidget"],
  customA: ["Custom", "builder", "builder design slot chart countdown checklist"],
  customB: ["Custom", "builder", "builder design slot chart countdown checklist"],
  customC: ["Custom", "builder", "builder design slot chart countdown checklist"],
  customD: ["Custom", "builder", "builder design slot chart countdown checklist"],
} as const satisfies Record<Widget, readonly [Category, Visual, string]>;
export const ordered = Object.keys(directory) as Widget[];

function normalize(text: string) {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[-’']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function searchLibrary(
  query: string,
  names: Record<Widget, string>,
  description: (id: Widget) => string,
) {
  const phrase = normalize(query);
  if (!phrase) return ordered;
  const terms = phrase.split(" ");
  return ordered
    .map((id) => {
      const title = normalize(names[id]);
      const [category, , keywords] = directory[id];
      const tags = normalize([title, widgets[id], category, keywords].join(" "));
      const text = tags + " " + normalize(description(id));
      const matches = (word: string) => {
        if (["ai", "pr", "ci", "cd"].includes(word)) return (" " + text + " ").includes(" " + word + " ");
        return word.length <= 2 ? (" " + text).includes(" " + word) : text.includes(word);
      };
      const rank =
        title === phrase
          ? 0
          : title.startsWith(phrase)
            ? 1
            : title.includes(phrase)
              ? 2
              : terms.every((term) => tags.includes(term))
                ? 3
                : 4;
      return { id, rank, found: terms.every(matches) };
    })
    .filter((item) => item.found)
    .sort((a, b) => a.rank - b.rank)
    .map((item) => item.id);
}
