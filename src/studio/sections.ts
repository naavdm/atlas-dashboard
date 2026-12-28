export const settingsSections = {
  display: [
    "Display",
    "theme appearance aurora ion text size density contrast weather units header clock cities week begins",
  ],
  presentation: ["Display mode", "screen widgets kiosk TV launch"],
  defaults: ["Tasks and projects", "priority default tracking task view"],
  costs: [
    "AI costs and tracking",
    "USD currency exchange rate pricing usage models quota budget project attribution rules",
  ],
  navigation: ["Navigation", "sidebar position reorder pages menu keyboard shortcuts startup"],
  resources: ["Resources", "motion graphics performance CPU battery refresh rest idle pause Digital Twin"],
  notifications: ["Notifications", "reminders alarms alerts quota warning quiet hours"],
  workspace: [
    "Workspace",
    "rename switch archive restore onboarding guided setup configure AI assistant codex Claude Hermes OpenClaw",
  ],
  workday: ["Workday", "start hour end hour"],
  privacy: ["Privacy", "idle cover hide private"],
  access: [
    "Data access",
    "integrations permissions collection credentials pause disconnect sources api keys",
  ],
  storage: ["Storage", "history retention quota local files"],
  backups: ["Backup and recovery", "backups restore export import recovery points password"],
  about: ["About Atlas", "help documentation version diagnostics licenses"],
  reset: ["Device preferences", "restore defaults reset settings"],
};
export function jumpToSetting(key: string) {
  if (!Object.hasOwn(settingsSections, key)) return;
  const heading = document.getElementById("setting-" + key);
  heading?.focus({ preventScroll: true });
  heading?.closest("section")?.scrollIntoView({ block: "start" });
}
