import { starterHome, starterIds } from "@shared/atlas-setup";
export const starterLabels = {
  overview: ["Overview", "Projects, tasks and time at a glance"],
  focus: ["Focus", "Timer, clock and notes"],
  full: ["Full Productivity", "The original eleven widgets, including Digital Twin"],
  developer: ["Developer", "System, Digital Twin, activity, projects and quota"],
  daily: ["Daily planner", "Daily briefing, tasks, goals, time and routines"],
  planner: ["Planner", "Calendar, to-dos, year progress, deadline and notes"],
};
export const localTemplates = starterIds.map((id) => ({
  name: starterLabels[id][0],
  description: starterLabels[id][1],
  layout: starterHome(id).layout,
}));
