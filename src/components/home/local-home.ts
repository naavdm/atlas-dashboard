import { starterHome, starterIds } from "@shared/atlas-setup";
export const starterLabels = {
  overview: ["Overview", "Six widgets including Codex quota"],
  focus: ["Focus", "Timer, clock and notes"],
  planner: ["Planner", "Year progress, deadline and notes"],
};
export const localTemplates = starterIds.map(id => ({
  name: starterLabels[id][0],
  description: starterLabels[id][1],
  layout: starterHome(id).layout,
}));
