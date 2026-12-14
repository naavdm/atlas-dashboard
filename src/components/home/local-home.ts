import { starterHome, starterIds } from "@shared/atlas-setup";
export const starterLabels = {
  overview: ["Overview", "To-dos, AI quota and five more widgets"],
  focus: ["Focus", "Timer, clock and notes"],
  planner: ["Planner", "To-dos, year progress, deadline and notes"],
};
export const localTemplates = starterIds.map(id => ({
  name: starterLabels[id][0],
  description: starterLabels[id][1],
  layout: starterHome(id).layout,
}));
