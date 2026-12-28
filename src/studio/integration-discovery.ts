import type { Source } from "@shared/connections";
import { sources, type Source as Wearable } from "@shared/wearables";

export const categories = {
  all: "All",
  AI: "AI",
  Work: "Work",
  Personal: "Personal",
  Systems: "Systems",
  Files: "Files",
};
export type Category = keyof typeof categories;
export type Field = "AI" | "Work" | "Systems" | "Personal";

const aliases: Partial<Record<Source, string>> = {
  hermes: "agent AI automations cron tokens cost jobs",
  openclaw: "agent AI automations cron tokens cost jobs",
  codex: "openai CLI AI usage project tokens desktop",
  claude: "anthropic CLI AI usage project tokens",
  openai: "API tokens projects JSON models responses chat completions Node.js recorder SDK",
  anthropic: "API tokens projects JSON models Node.js recorder SDK",
  openrouter: "API key usage quota credits balance limits",
  openrouterFile: "API tokens projects JSON models generations Node.js recorder SDK",
  agentFeed: "agents automations tasks",
  paperclip: "agents usage spending",
  gemini: "google AI usage API tokens projects JSON models Node.js recorder SDK",
  googleCalendar: "gcal events appointments",
  outlook: "office 365 microsoft events appointments",
  microsoft: "outlook tasks microsoft todo",
  oneDrive: "microsoft storage cloud",
  googleDrive: "storage cloud",
  dropbox: "storage cloud",
  todoist: "to do projects tasks",
  google: "to do list",
  github: "repo project code issues PRs CI actions",
  gitlab: "repo project code issues MR",
  bitbucket: "repo project code",
  clockify: "timer hours project time tracking",
  toggl: "timer hours project time tracking",
  wakatime: "coding hours project time tracking",
  rescuetime: "tracked hours time tracking productivity pulse daily activity",
  weather: "forecast weather",
  site: "url monitor uptime checks",
  metricFile: "custom metrics",
  metricApi: "custom metrics",
};

function normalize(text: string) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// Match words in any order, including joined and separated brand names.
// Only public descriptions and a connection's user-visible label are passed here.
export function discovery(text: string, category: Category) {
  const clean = normalize(text),
    words = clean.split(" ");
  function matches(value: string) {
    if (!clean) return !text.trim();
    const label = normalize(value);
    const parts = label.split(" ");
    if (words.every((word) => parts.some((part) => part.startsWith(word)))) return true;
    const compact = words.join("");
    return (
      compact.length >= 3 &&
      parts.some((_, i) =>
        parts
          .slice(i, i + 3)
          .join("")
          .startsWith(compact),
      )
    );
  }
  function includes(group: Field, file: boolean) {
    return category === "all" || category === group || (category === "Files" && file);
  }
  function service(
    key: Source,
    label: string,
    desc: { group: Field; body: string },
    method: string,
    name = "",
  ) {
    return (
      includes(desc.group, method === "Local export") &&
      matches(
        [
          label,
          name,
          aliases[key],
          desc.body,
          method,
          desc.group,
          method === "Local export" ? "file" : "",
        ].join(" "),
      )
    );
  }
  const manual = (Object.keys(imports) as ImportId[]).filter((key) => {
    const { title, body, group, terms } = imports[key];
    return includes(group, true) && matches([title, body, terms, group, "manual import files"].join(" "));
  });
  const calendar =
    includes("Work", true) &&
    matches(
      "Calendars ics iCalendar feeds Google Outlook Microsoft Apple calendar iCloud Nextcloud CalDAV export subscriptions events files import URL schedule agenda",
    );
  const quota =
    includes("AI", false) &&
    matches(
      "AI quota ChatGPT OpenAI Codex Anthropic Claude Code subscription allowance usage limits reset time manual",
    );
  const quotaSource: "codex" | "claude" = quota && /\b(claude|anthropic)\b/.test(clean) ? "claude" : "codex";
  const watchKeys = (Object.keys(sources) as Wearable[]).filter((key) =>
    matches(
      [
        "wearables Digital Twin personal status fitness health watches smartwatch tracker sleep heart rate steps files import manual",
        key,
        sources[key][0],
        watchAliases[key],
      ].join(" "),
    ),
  );
  const twin = includes("Personal", true) && watchKeys.length > 0;
  const brand = twin && watchKeys.length === 1 ? watchKeys[0] : undefined;
  return { service, manual, calendar, quota, quotaSource, twin, brand };
}

const watchAliases: Partial<Record<Wearable, string>> = {
  garmin: "body battery stress",
  apple: "iOS iPhone Apple Health HealthKit XML",
  android: "Android companion Google",
  samsung: "Samsung Health Android companion",
  fitbit: "Google Fitbit",
  whoop: "strain recovery",
  oura: "readiness",
};
export const imports = {
  markdown: {
    title: "Markdown notes",
    body: "Bring in a note from Obsidian or any Markdown editor and choose checklist items to make into tasks.",
    group: "Work",
    terms: "md plain text",
  },
  tasks: {
    title: "Task files",
    body: "Review tasks from a spreadsheet, an Atlas export or a pasted list.",
    group: "Work",
    terms: "CSV JSON checklist paste to do",
  },
  time: {
    title: "Work time",
    body: "Match CSV columns to projects and check time entries before importing.",
    group: "Work",
    terms: "time tracking hours duration work log",
  },
  usage: {
    title: "AI usage records",
    body: "Add a JSON file of manual entries with token counts, costs or project details.",
    group: "AI",
    terms: "model agent tokens",
  },
  costs: {
    title: "Organization costs",
    body: "Review OpenAI and Anthropic cost reports on this device. These stay separate from usage estimates.",
    group: "AI",
    terms: "API billing invoice expenses json",
  },
} as const;
export type ImportId = keyof typeof imports;
