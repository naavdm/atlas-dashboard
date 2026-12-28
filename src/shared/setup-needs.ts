import type { homeWidgetIds } from "./atlas-home-preferences";

type Widget = (typeof homeWidgetIds)[number];
// These slots contain locally designed widgets. A setup proposal can neither
// create their contents nor guarantee a slot is safe to show on another device.
export const builderSlots = ["customA", "customB", "customC", "customD"] as const;

const host = "Use an installed Atlas workspace for host readings.";
const personal = "Include the personal aim and add your readings in Atlas.";
const project = "Add a project or keep the proposed project.";
const jobs = "Add a local tracker or select a connected tool with jobs.";
const builder = "Add your own designed widgets in Widget Library.";

// Safe to share verbatim. This is the static guide, never a workspace inventory.
// Keep the instructions for a held widget identical in the prompt and in Atlas.
export const setupNeeds: Partial<Record<Widget, string>> = {
  status: host,
  resources: host,
  storage: host,
  backups: host,
  network: host,
  twin: personal,
  health: personal,
  sleep: personal,
  deadline: "Choose a Home deadline separately. A project target does not set it.",
  trajectory: project,
  milestones: project,
  distribution: "Add an open task or keep a proposed task.",
  insight: "Start tracking work. If personal insights are on, include the personal aim.",
  usage: "Log tokens or select a tool reporting tokens in the last 30 days.",
  budget: "Set an AI budget, log costs or include usage. Only matching monthly costs count.",
  quota: "Record a current allowance or check for a supported quota reading in Atlas.",
  jobs,
  automationGauge: jobs,
  agents: "Add an agent or select a tool reporting agent activity.",
  commits: "Select GitHub, Bitbucket or GitLab with repository tracking and recent commits.",
  reviews: "Select a connected tool with tasks, issues or reviews.",
  builds: "Select GitHub with builds or releases.",
  cloudStorage: "Select a connected drive reporting capacity.",
  weather: "Select and connect Open-Meteo.",
  docker: "Select and connect Docker.",
  services: "Connect a website, Uptime Kuma, Tailscale or Prometheus.",
  serverMonitor: "Select a connected service, Docker or Home Assistant.",
  uptime: "Connect Website status and enable history for at least one known check.",
  customA: builder,
  customB: builder,
  customC: builder,
  customD: builder,
};

export function widgetGuide(ids: readonly Widget[]) {
  const groups = new Map<string, Widget[]>();
  for (const id of ids) {
    const need = setupNeeds[id];
    if (!need) continue;
    const shared = groups.get(need) ?? [];
    shared.push(id);
    groups.set(need, shared);
  }
  return [...groups].map(([need, group]) => group.join(", ") + " — " + need).join("\n");
}
