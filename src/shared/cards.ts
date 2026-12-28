// Append IDs only. Existing layouts keep new cards hidden until an owner adds them.
function card(
  title: string,
  lane: "left" | "center" | "right",
  description: string,
  options: Record<string, string>,
) {
  return { title, lane, description, options };
}
const dial = { detail: "Value and caption", value: "Value only" };
export const cards = {
  status: card("System Status", "left", "View the local server, CPU, memory, disk and connected sources.", {
    all: "System and sources",
    host: "Computer only",
    links: "Sources only",
  }),
  activity: card(
    "Activity Stream",
    "center",
    "See recent changes across your projects, jobs and workspace.",
    { recent: "Latest activity", failures: "Failed checks", work: "Tasks and projects" },
  ),
  insight: card("Atlas Insight", "right", "Compare your recent output with earlier records.", {
    "7": "7 days",
    "28": "28 days",
    "90": "90 days",
  }),
  automationGauge: card(
    "Automations",
    "center",
    "See the active share of your scheduled jobs and manual trackers.",
    dial,
  ),
  goalGauge: card("Goal progress", "center", "Follow a pinned goal, or the next active goal by date.", dial),
  trajectory: card(
    "Project tracker",
    "left",
    "Keep your pinned project, release target and blockers in view.",
    { overview: "Progress and target", steps: "Upcoming milestones" },
  ),
  agents: card("Agent activity", "left", "Check Hermes gateway records and tracked agents.", {
    recent: "Recent agents",
    manual: "Local profiles",
  }),
  usage: card("AI Usage", "left", "See recorded AI consumption, with a breakdown by model or project.", {
    model: "Models · 7 days",
    project: "Projects · 7 days",
    agent: "Agents · 30 days",
    provider: "Providers · 30 days",
    job: "Automations · 30 days",
    activity: "Work types · 30 days",
    repository: "Repositories · 30 days",
  }),
  budget: card("AI budget", "left", "Compare the selected monthly measure with your target in AI Usage.", {
    cost: "Use monthly budget setting",
    billed: "Reported charges only",
  }),
  builds: card("Builds & releases", "right", "View GitHub workflow results and published release tags.", {
    all: "Builds and releases",
    failed: "Failed builds",
    releases: "Release tags",
  }),
  reviews: card("Review queue", "right", "Track pull requests, issues and tasks from connected services.", {
    review: "Pull and merge requests",
    issue: "Issues",
    task: "Connected tasks",
    all: "All work items",
  }),
  services: card("Service checks", "left", "Check HTTPS availability and integration errors.", {
    all: "Sites and connections",
    sites: "Website checks",
    errors: "Problems only",
  }),
  habits: card("Daily routines", "right", "Check in on scheduled routines without leaving Home.", {
    today: "Today",
    pending: "Still to do",
  }),
  week: card("Time logged", "left", "Compare recorded hours with your weekly goal.", {
    week: "Current week",
    today: "Today",
  }),
  bookmarks: card("Shortcuts", "right", "Open your own saved HTTPS bookmarks.", {
    recent: "Recently saved",
    name: "Alphabetical",
  }),
  counters: card("Counters", "right", "Update custom measurements and see progress toward a target.", {
    all: "All counters",
    targets: "With targets only",
  }),
  notes: card("Notebook", "right", "Read and open notes from your workspace.", {
    pinned: "Pinned notes",
    recent: "Recently edited",
  }),
  briefing: card(
    "Daily briefing",
    "center",
    "See the next items on your schedule alongside tasks and deadlines.",
    { today: "Rest of today", tomorrow: "Tomorrow", late: "Overdue tasks" },
  ),
  jobs: card("Run monitor", "center", "See upcoming runs and check the most recent outcomes.", {
    next: "Next expected",
    failed: "Last run failed",
    recent: "Last recorded",
  }),
  zones: card("World clocks", "left", "Follow time in your chosen cities with daylight saving adjustments.", {
    device: "Device format",
    "24": "24 hours",
    "12": "12 hours",
  }),
  milestones: card(
    "Milestones",
    "right",
    "See upcoming project milestones and late targets across releases.",
    { all: "All open", dated: "With a date", late: "Overdue" },
  ),
  focusQueue: card("Next actions", "center", "Pick a high-priority task or see what is blocked.", {
    priority: "Highest priority",
    blocked: "Blocked",
    short: "Under 20 minutes",
  }),
  resources: card("CPU & memory", "left", "Local processor, memory usage and the workspace disk.", {
    cpu: "Processor and memory",
    disk: "Storage",
    all: "All resources",
  }),
  network: card("Network", "left", "Network adapters and latest checks without exposing addresses.", {
    all: "Interfaces and websites",
    host: "Interfaces only",
  }),
  uptime: card("Website history", "left", "Track observed checks of your configured HTTPS websites.", {
    all: "All observed",
    day: "Last 24 hours",
    week: "7 days",
  }),
  docker: card("Docker", "center", "Local container states via the Docker Engine.", {
    all: "All containers",
    running: "Running only",
    other: "Not running",
  }),
  backups: card("Backups", "left", "View and verify Atlas recovery points for this workspace.", {
    recent: "Latest backup",
    history: "Last three backups",
  }),
  weather: card("Weather", "right", "Conditions and five-day forecast for your chosen location.", {
    forecast: "5 days",
    now: "Current only",
  }),
  storage: card("Disk space", "left", "Available capacity on the volume holding your Atlas data.", {
    available: "Free space first",
    used: "Used space first",
  }),
  health: card("Health trends", "right", "Chart a personal metric from your local tracker or manual log.", {
    "7": "7 days",
    "30": "30 days",
    "90": "90 days",
  }),
  sleep: card("Sleep", "right", "Check recorded sleep durations and the mean for your selected period.", {
    "7": "7 days",
    "30": "30 days",
    "90": "90 days",
  }),
  output: card(
    "Weekly output",
    "center",
    "Review completed work, recorded time and check-ins across seven days.",
    { tasks: "Completed tasks", checks: "Routine check-ins", minutes: "Logged minutes" },
  ),
  distribution: card(
    "Task distribution",
    "right",
    "See the open workload by project, in tasks or estimated minutes.",
    { tasks: "Open tasks", minutes: "Minutes", due: "Due through today" },
  ),
  commits: card("Repository activity", "center", "Recent commits from GitHub, verified GitLab and Bitbucket repositories.", {
    all: "Recent commits",
    week: "Last seven days",
  }),
  focusStats: card("Focus statistics", "left", "Review completed focus sessions and time spent by project.", {
    "7": "7 days",
    "30": "30 days",
    "90": "90 days",
  }),
  stopwatch: card("Stopwatch", "left", "Time an activity, then save the duration to your project.", {
    clock: "Hours, minutes and seconds",
    minutes: "Minutes only",
  }),
  customA: card(
    "Widget A",
    "left",
    "Create a chart, countdown or checklist in Widget builder. Your data stays separate from shared layouts.",
    { detailed: "With details", simple: "Compact" },
  ),
  customB: card(
    "Widget B",
    "center",
    "Create a chart, countdown or checklist in Widget builder. Your data stays separate from shared layouts.",
    { detailed: "With details", simple: "Compact" },
  ),
  customC: card(
    "Widget C",
    "right",
    "Create a chart, countdown or checklist in Widget builder. Your data stays separate from shared layouts.",
    { detailed: "With details", simple: "Compact" },
  ),
  customD: card(
    "Widget D",
    "center",
    "Create a chart, countdown or checklist in Widget builder. Your data stays separate from shared layouts.",
    { detailed: "With details", simple: "Compact" },
  ),
  serverMonitor: card(
    "Server monitor",
    "left",
    "See service and scrape status across configured monitoring sources.",
    { all: "All results", issues: "Failures only", summary: "Summaries" },
  ),
  cloudStorage: card(
    "Cloud storage",
    "left",
    "Review capacity for connected OneDrive, Google Drive and Dropbox accounts.",
    {
      limits: "Capacity and usage",
      compact: "Summary only",
    },
  ),
};
export type CardId = keyof typeof cards;
export const cardIds = Object.keys(cards) as CardId[];
export const cardMap = <T>(fn: (id: CardId) => T) =>
  Object.fromEntries(cardIds.map((id) => [id, fn(id)])) as Record<CardId, T>;
export const isCard = (key: string): key is CardId => Object.hasOwn(cards, key);
