import { isApiReader } from "@shared/api-recording";
import { CodexTracking } from "./CodexTracking";
import { ApiRecording } from "./ApiRecording";
import { originNames, usageOrigin } from "@shared/usage-origin";
import { clockifyRegions } from "@shared/connected-time";
import { canonicalRepository } from "@shared/project-path";
import { gitlabTitle } from "@shared/gitlab";
import { metricPath, metricSource } from "@shared/metric";
import { PendingTools } from "./setup/PendingTools";
import { SetupActions } from "./setup/SetupActions";
import { calendarClock } from "../lib/zoned";
import { openGuide } from "./Guide";
import { CapacityDetails } from "./CloudCapacity";
import { isCalendarSource, manualGoogleId, type CalendarPick } from "@shared/calendar-choice";
import { CalendarSelection, CalendarDisplay, CalendarList, type CalendarMode } from "./CalendarSelection";
import { ProviderAccess } from "./ProviderAccess";
import { ProviderSignIn } from "./ProviderSignIn";
import { googleSource } from "@shared/google";
import { counted } from "@shared/wording";
import { useEffect, useRef, useState } from "react";
import { monitoringSource, sourceHealth } from "@shared/status-checks";
import { ConnectionDetails, connectionMethod, ReadingStatus, readingEvidence, VerifiedRead, waitingForLocalData } from "./ConnectionStatus";
import { ConnectionReview } from "./ConnectionReview";
import { DetectSources } from "./DetectSources";
import { QuotaSetup } from "./QuotaSetup";
import { categories, discovery, imports, type Category, type ImportId } from "./integration-discovery";
import { sources as wearables } from "@shared/wearables";
import { CostReports } from "./CostReports";
import { TimeImport } from "./TimeImport";
import { UsageImport } from "./UsageEdit";
import "./integrations.css";
import {
  Activity,
  Bot,
  BookOpen,
  CalendarDays,
  ChevronLeft,
  CircuitBoard,
  Clock3,
  Cloud,
  Code2,
  FileCheck,
  GitBranch,
  ListChecks,
  LockKeyhole,
  Network,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Server,
  Terminal,
  Watch,
  type LucideIcon,
} from "lucide-react";
import {
  localTokenSources,
  driveSources,
  canRetainHistory,
  providers,
  connectors,
  supportsToken,
  needsToken,
  connectionInfo,
  localSources,
  type Config,
  type Source,
  type Connection,
  type Connections,
} from "@shared/connections";
import { useCalendarControl } from "../components/home/HomeCalendar";
import { HomeTwin } from "../components/home/HomeTwin";
import { SaveForm, Empty, Modal, Load, Title, FormActions, ErrorLine, Panel, Segments, OutLink } from "./ui";
import { useStudio, go } from "./state";
import { useRetryGate, useConnectionAction, useConnectionVersion, useSources } from "./connections";
import { SourceItems, InboxReports } from "./Imports";

type Descriptor = {
  icon: LucideIcon;
  body: string;
  target?: string;
  group: "AI" | "Work" | "Systems";
  note?: string;
  docs?: string;
};
const catalog: Record<Source, Descriptor> = {
  hermes: {
    icon: Bot,
    body: "Scheduled jobs, gateway status and session usage.",
    group: "AI",
    target: "Profile name",
    note: "Reads job names, run times and session counters under .hermes. Leave the profile empty for the default. Atlas cannot run or edit jobs.",
  },
  paperclip: {
    icon: Bot,
    body: "Company reporting structure and optional costs by agent and model.",
    group: "AI",
    target: "Company ID",
    note: "Choose one trusted local Paperclip company by UUID. Reads its organization view on 127.0.0.1. No login, issues or agent configurations are requested. Only local installations with access to this view can connect.",
  },
  cursor: {
    icon: FileCheck,
    group: "AI",
    body: "Local token usage by model and day from one personal export.",
    note: "Download Usage → Export CSV from Cursor. Save one person’s file as .atlas-usage/cursor.csv in your home folder. Refresh replaces the current view. Up to 10,000 rows and 8 MB. Cost labels and user identifiers are excluded.",
    docs: "https://cursor.com/dashboard/usage",
  },
  copilot: {
    icon: GitBranch,
    group: "AI",
    body: "Personal Copilot credits by model, provider-reported net cost and token fields.",
    target: "GitHub username",
    note: "Use a separate fine-grained personal access token with Plan user permission set to read. Checks one calendar month for your GitHub account. See AI Usage for the billing report. No repository access is required.",
    docs: "https://docs.github.com/en/rest/billing/usage?apiVersion=2026-03-10#get-billing-ai-credit-usage-report-for-a-user",
  },
  openai: {
    icon: CircuitBoard,
    group: "AI",
    body: "Token counts from your app’s OpenAI API responses.",
    note: "Save .atlas-usage/openai.json in your user folder. Include object, id, model, usage and the time in Unix seconds. Use created_at for Responses or created for Chat Completions. Exclude message text and keys.",
  },
  openrouterFile: {
    icon: CircuitBoard,
    group: "AI",
    body: "Tokens by model from saved generations. Charges exclude requests made with your own provider key.",
    note: "Save OpenRouter /generation records as .atlas-usage/openrouter.json in your user folder. Include id, model, created_at, native_tokens_prompt and native_tokens_completion. Exclude credentials and message text.",
    docs: "https://openrouter.ai/docs/api/api-reference/generations/get-generation",
  },
  anthropic: {
    icon: CircuitBoard,
    group: "AI",
    body: "Local Messages API input, cache creation, reads and output.",
    note: "Save .atlas-usage/anthropic.json in your user folder. For each Message use an object containing at (ISO timestamp) and response (type, id, model and usage). Exclude content and API keys.",
  },
  gemini: {
    icon: CircuitBoard,
    group: "AI",
    body: "Local GenerateContent response, thinking and cache token counts.",
    note: "Save .atlas-usage/gemini.json in your user folder. Each record needs responseId, usageMetadata and createTime. If the time is missing, wrap the record with at (ISO timestamp) and response. Exclude content and API keys.",
  },
  openclaw: {
    icon: Bot,
    body: "Scheduled automations, run history and reported token totals.",
    group: "AI",
    note: "Reads job names, agent labels, schedules, outcomes and usage counters from the local .openclaw/state database. Messages and job instructions stay private. Enabling history keeps up to 500 recent results.",
    docs: "https://docs.openclaw.ai/automation/cron-jobs",
  },
  agentFeed: {
    icon: Bot,
    body: "Task suggestions, job results, usage and progress from your own local agent.",
    group: "AI",
    target: "Feed name",
    note: "Your agent writes a v1 JSON snapshot in .atlas-agents inside your user folder. Enter the file name without .json using lowercase letters, digits, hyphens or underscores. Atlas can only read it. Review tasks and project reports before adding them. For the Atlas MCP helper, open a saved project and choose Connect an MCP client.",
  },
  codex: {
    icon: Terminal,
    body: "Token totals by session, model and project folder.",
    group: "AI",
    note: "Reads local session counters and folder names. A thread’s total is assigned to its latest activity. Session files are skipped unless you enable token details.",
  },
  claude: {
    icon: Code2,
    body: "Recorded input, output and cache tokens.",
    group: "AI",
    note: "Scans recent top-level JSONL transcripts under .claude/projects locally for usage metadata. Message text never leaves the reader. Large files and subagents may be omitted.",
  },
  reports: {
    icon: FileCheck,
    body: "Review progress reports from your agents.",
    group: "AI",
    note: "Create .atlas-reports in your home folder. Save one JSON report per file. Use the instructions under Projects → Agent reports. Files never change a project without your approval.",
  },
  github: {
    icon: GitBranch,
    body: "Issues, milestones, commits, pull requests, releases and Actions.",
    group: "Work",
    target: "Owner/repository",
    docs: "https://github.com/settings/personal-access-tokens",
    note: "For private access, use a fine-grained token with read access to selected repositories only.",
  },
  gitlab: {
    icon: GitBranch,
    body: "Open GitLab.com issues and merge requests, with optional commits and milestones.",
    group: "Work",
    target: "Group/project",
    docs: "https://docs.gitlab.com/user/profile/personal_access_tokens/",
    note: "For private projects use a token with read_api access. Nested groups are supported.",
  },
  toggl: {
    icon: Clock3,
    group: "Work",
    body: "Review completed timers and add selected intervals to your Time page.",
    note: "In Toggl Track, open Profile settings and copy your personal API token. This token can grant write access. Atlas only reads your last seven days and ignores descriptions. Refresh starts on manual. Review the intervals in Time before importing.",
    docs: "https://engineering.toggl.com/docs/authentication/",
  },
  clockify: {
    icon: Clock3,
    group: "Work",
    body: "Review your own completed Clockify intervals before importing them into Time.",
    target:"Clockify workspace ID",
    note: "Open workspace settings and copy the 24-character ID after /workspaces/ in the address. Choose the correct data region and use an API key from Profile settings. It can grant write access. Atlas requests only your profile and your last seven days of entries. Breaks, active timers and descriptions are excluded. Refresh starts on manual.",
    docs:"https://docs.clockify.me/",
  },
  wakatime: {
    icon: Code2,
    group: "Work",
    body: "See estimated coding time by project and day, separate from logged hours.",
    note: "Copy your API key from WakaTime Settings or supply a delegated access token with read_summaries.projects. Atlas reads seven days of summaries, keeps daily totals and project labels in memory, and never logs them as work. Refresh starts on manual.",
    docs: "https://wakatime.com/developers/",
  },
  rescuetime: {
    icon: Activity,
    group: "Work",
    body: "Daily tracked time and Productivity Pulse, separate from logged work.",
    note: "Create a personal key in RescueTime under Account Settings → API. It can also grant write access. Atlas only reads daily summaries. It discards categories and keeps dates, totals and Pulse scores in memory.",
    docs: "https://help.rescuetime.com/article/464-getting-your-api-key",
  },
  todoist: {
    icon: ListChecks,
    body: "Active tasks, deadlines and project names.",
    group: "Work",
    note: "Use a personal API token. Task completion and edits stay local.",
    docs: "https://todoist.com/app/settings/integrations/developer",
  },
  trello: {
    icon: ListChecks,
    body: "Open board cards with list names and dates.",
    target: "Board ID or short link code",
    group: "Work",
    note: "Enter your own Trello app key and read-only user token. Board IDs are 24 hex digits or the eight characters after /b/ in the board URL. Closed and due-complete cards are excluded. Dates use the recorded UTC day.",
    docs: "https://developer.atlassian.com/cloud/trello/guides/rest-api/authorization/",
  },
  jira: {
    icon: ListChecks,
    body: "Your active assigned issues, deadlines and project names.",
    target: "Cloud ID",
    group: "Work",
    note: "Use a delegated Atlassian OAuth token for this Jira site with read:jira-work access. Enter the site’s Cloud ID and replace the token here when it expires.",
    docs: "https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/",
  },
  notion: {
    icon: FileCheck,
    body: "Pages in a task data source. Map dates and completed work.",
    target: "Data source ID",
    group: "Work",
    note: "Grant your Notion connection read content access to the chosen data source. Enter its ID and internal connection token. Mapping property names is optional and case sensitive.",
    docs: "https://developers.notion.com/reference/query-a-data-source",
  },
  bitbucket: {
    icon: GitBranch,
    body: "Open pull requests and recent commits.",
    target: "Workspace/repository",
    group: "Work",
    note: "Use a public Bitbucket repository or a read-only bearer token with repository and pull request access.",
    docs: "https://developer.atlassian.com/cloud/bitbucket/rest/intro/",
  },
  linear: {
    icon: ListChecks,
    body: "Your assigned issues and project deadlines.",
    group: "Work",
    note: "Use a personal API key with read access to your teams.",
    docs: "https://linear.app/developers/graphql",
  },
  googleCalendar: {
    icon: CalendarDays,
    body: "Read your primary Google Calendar or choose another calendar.",
    group: "Work",
    note: "Use a delegated access token with calendar.events.readonly. Calendar subscriptions and ICS imports are available without a token under Manage calendars. Choose one connection per calendar to avoid duplicates.",
    docs: "https://developers.google.com/workspace/calendar/api/auth",
  },
  outlook: {
    icon: CalendarDays,
    body: "Read your primary Outlook calendar or choose another calendar.",
    group: "Work",
    note: "Use a delegated Microsoft Graph token with Calendars.ReadBasic. Calendar subscriptions and ICS imports are available without a token under Manage calendars. Choose one connection per calendar to avoid duplicates.",
    docs: "https://learn.microsoft.com/en-us/graph/api/calendar-list-calendarview?view=graph-rest-1.0",
  },
  microsoft: {
    icon: ListChecks,
    body: "Open tasks across your Microsoft To Do lists.",
    group: "Work",
    note: "Use a delegated Microsoft Graph access token with Tasks.Read. Paste the token alone. When it expires, change it here. Atlas only reads lists, titles, due dates and importance.",
    docs: "https://learn.microsoft.com/en-us/graph/api/todotasklist-list-tasks?view=graph-rest-1.0",
  },
  google: {
    icon: ListChecks,
    body: "Google Tasks lists, due dates and assigned tasks.",
    group: "Work",
    note: "Use an OAuth access token with the tasks.readonly scope. When it expires, replace it here. Google Tasks API access must be enabled for the issuing app.",
    docs: "https://developers.google.com/workspace/tasks/auth",
  },
  asana: {
    icon: ListChecks,
    body: "Open tasks from one Asana project.",
    target: "Numeric project ID",
    group: "Work",
    note: "Enter the project ID from its URL and your personal access token. Atlas reads task titles, dates and links.",
    docs: "https://developers.asana.com/docs/personal-access-token",
  },
  clickup: {
    icon: ListChecks,
    body: "Open tasks and subtasks from one list.",
    target: "Numeric list ID",
    group: "Work",
    note: "Use a personal token. Due dates are derived from UTC timestamps.",
    docs: "https://developer.clickup.com/docs/authentication",
  },
  weather: {
    icon: Cloud,
    body: "Current conditions and a five-day local forecast.",
    group: "Systems",
    target: "Latitude, longitude",
    note: "For personal, non-commercial use. Enter approximate coordinates, e.g. 52.37, 4.90. Open-Meteo receives these coordinates when you refresh. No GPS access.",
    docs: "https://open-meteo.com/en/terms",
  },
  tailscale: {
    icon: Network,
    group: "Systems",
    body: "Local connection and aggregate peer availability.",
    note: "Runs tailscale status --json using the standard installation. Shows control connection and counts only. No names, IPs, routes or account details. No sign-in or changes.",
    docs: "https://tailscale.com/kb/1080/cli",
  },
  n8n: {
    icon: Network,
    group: "Systems",
    target: "Workflow ID",
    body: "Monitor the last reported execution and recent results.",
    note: "Use a running, trusted local n8n at 127.0.0.1 on port 5678. Use a key with execution:list access and the workflow ID from its editor URL. Atlas reads up to 100 execution records without their payloads. Activation and schedules remain unknown.",
    docs: "https://docs.n8n.io/connect/n8n-api/authentication/",
  },
  homeassistant: {
    icon: Server,
    group: "Systems",
    target: "Entity ID",
    body: "Track one local sensor, switch or automation.",
    note: "Use a trusted local Home Assistant at 127.0.0.1 on port 8123. Enter a sensor, binary_sensor, switch or automation ID. Use a dedicated account with the least access possible. A token can permit more than reading. Atlas reads one entity and never calls services.",
    docs: "https://developers.home-assistant.io/docs/api/rest/",
  },
  metricFile: {
    icon: FileCheck,
    group: "Systems",
    target: "Metric file name",
    body: "Show a numeric field from your own JSON file.",
    note: "Reads one number from .atlas-metrics/name.json inside your home folder. Enter a lowercase file name without the extension. Up to 512 KB. Select the connection in Widget builder.",
  },
  metricApi: {
    icon: Code2,
    group: "Systems",
    target: "Public JSON URL",
    body: "Chart a field from a public HTTPS endpoint.",
    note: "Use a public HTTPS URL without credentials, query parameters, custom ports or redirects. Sends a GET request on each check. Limit 512 KB. Avoid secret paths. Only the selected number is returned to the dashboard. Use it in Widget builder.",
  },
  prometheus: {
    icon: Activity,
    group: "Systems",
    body: "Successful scrapes by job on your local Prometheus.",
    note: "Reads the up metric from 127.0.0.1 on port 9090. Atlas groups up to 2,000 results by job and omits instance labels and URLs.",
    docs: "https://prometheus.io/docs/prometheus/latest/querying/api/",
  },
  kuma: {
    icon: Server,
    group: "Systems",
    target: "Public status page URL",
    body: "Monitor status and latest reported latency.",
    note: "Use a public HTTPS page ending in /status/your-page. Reads the Uptime Kuma status and heartbeat feeds. No login, redirects or private hosts.",
    docs: "https://github.com/louislam/uptime-kuma",
  },
  docker: {
    icon: Server,
    body: "Running and stopped local containers.",
    group: "Systems",
    note: "Reads names and states over the default Docker Engine socket using API 1.44. Requires existing access. No remote hosts, commands or logs.",
    docs: "https://docs.docker.com/reference/api/engine/",
  },
  ollama: {
    icon: CircuitBoard,
    body: "Models installed on this device and their sizes.",
    group: "AI",
    note: "Checks the local model list on port 11434. No model is run or downloaded.",
  },
  openrouter: {
    icon: Cloud,
    body: "Spending and remaining limits reported for your API key.",
    group: "AI",
    note: "View key totals under AI Usage. They stay separate from your budget. For tokens by model or project, connect the OpenRouter usage file.",
    docs: "https://openrouter.ai/settings/keys",
  },
  oneDrive: {
    icon: Cloud,
    body: "Storage totals for an existing Microsoft drive.",
    group: "Systems",
    target: "Existing Microsoft Graph drive ID",
    note: "Supply a drive ID, never a sharing link. Files.Read can read files. Atlas requests only the quota of this drive. It never uses the default-drive lookup or provisions a drive.",
    docs: "https://learn.microsoft.com/en-us/graph/api/drive-get",
  },
  googleDrive: {
    icon: Cloud,
    group: "Systems",
    body: "Google storage and Drive usage.",
    note: "The drive.metadata.readonly permission allows file metadata access. Atlas requests storage totals only, including Drive and trash usage if reported. No file list or contents.",
    docs: "https://developers.google.com/workspace/drive/api/reference/rest/v3/about",
  },
  dropbox: {
    icon: Cloud,
    group: "Systems",
    body: "Personal or team storage totals from Dropbox.",
    note: "Use a Dropbox user access token with account_info.read. Atlas uses the read-only get_space_usage operation. It never lists files. Reconnect when the token expires.",
    docs: "https://www.dropbox.com/developers/documentation/http/documentation#users-get_space_usage",
  },
  site: {
    icon: Network,
    body: "Public HTTPS availability and response time.",
    target: "HTTPS URL",
    group: "Systems",
    note: "Sends one HEAD request. Redirects count as reachable. Use a public path without secrets. No login, custom port, query, private address or fragment is allowed.",
  },
};
export function integrationBlock(source: Source, data: Connections) {
  const local = localSources.includes(source);
  return data.preview && (needsToken.includes(source) || local)
    ? "Available in your local install"
    : local && source !== "ollama" && !data.homeAvailable
      ? "Start with the desktop app or ./atlas"
      : "";
}
function MonitorCheck({ row, busy, check }: { row: Connection; busy: boolean; check: () => void }) {
  const waiting = useRetryGate(row);
  const { now, prefs } = useStudio();
  const status = sourceHealth(row, now, prefs.refresh);
  return (
    <div className="st-tools">
      <button type="button" className="st-btn" disabled={busy || waiting}
        title={waiting ? "Waiting for the provider" : "Check using the saved settings"}
        onClick={check}>
        <RefreshCw size={15} aria-hidden />
        Recheck monitor
      </button>
      {status.current && row.data && <small aria-live="polite">{row.data.summary}</small>}
    </div>
  );
}

type EditorProps = {
  source: Source;
  row?: Connection;
  data: Connections;
  close: () => void;
  target?: string;
  saved: (id: string) => void;
  verify?: boolean;
  guided?: boolean;
  onImported?: () => void;
};
function Edit(props: EditorProps) {
  // A background query may change the account shown on the page. Only
  // rebase the draft when the owner explicitly reloads the latest settings.
  const [opened, open] = useState({ row: props.row, version: 0 });
  const [method, select] = useState<"token" | "signin">();
  const source = props.source;
  const delegated = googleSource(source) || source === "microsoft" || source === "outlook" || source === "oneDrive";
  if (!opened.row && delegated && !props.data.preview && !method) return (
    <ProviderAccess source={source} select={select} secure={props.data.secureStorage}
      close={props.close} imported={props.onImported} />
  );
  return <ConnectionForm {...props} key={opened.version} row={opened.row}
    initialSignIn={method === "signin"} methods={method ? () => select(undefined) : undefined}
    source={opened.row?.config.source ?? props.source}
    reload={(row) => open({ row, version: opened.version + 1 })} />;
}
const gitlabTitleError = "Use up to 120 characters. Leave the field blank for all titles. GitLab reserves Any and None.";

function ConnectionForm({
  source,
  row,
  data,
  close,
  target,
  saved,
  verify: requestedCheck,
  guided,
  reload,
  initialSignIn,
  methods,
}: EditorProps & { reload: (row: Connection) => void; initialSignIn: boolean; methods?: () => void }) {
  const { busy, send, error, setError } = useConnectionAction();
  const configured = (target: string) => data.sources.some(s=>s.config.source===source && s.config.target===target);
  const calendar = isCalendarSource(source);
  const primary = calendar && configured("");
  const [mode, setMode] = useState<CalendarMode>(
    primary ? source === "googleCalendar" ? "manual" : "list" : "primary",
  );
  const secondary = calendar && !row && mode !== "primary";
  const listing = secondary && mode === "list";
  const [pick, setPick] = useState<CalendarPick>();
  const [choiceLabel, setChoiceLabel] = useState("");
  function choose(value?: CalendarPick, name?: string) {
    setPick(value);
    setChoiceLabel(name?.slice(0,64).trim() ?? "");
    setError("");
  }
  const labelEdited = useRef(false);
  const count = data.sources.filter(s => s.config.source === source).length;
  const preferred = source === "codex" ? configured("cli") ? "desktop" : "cli"
    : isApiReader(source) && configured("") ? "recorder" : "";
  const defaultLabel = (target: string) => isApiReader(source) && target === "recorder"
    ? providers[source].replace(" usage file", " · Node recorder")
    : providers[source] + (primary ? " · " + (count + 1) : "");
  const repository = source === "github" ? "github.com" : source === "gitlab" ? "gitlab.com" : source === "bitbucket" ? "bitbucket.org" : "";
  const [config, change] = useState<Config>(
    () =>
      row?.config ?? {
        id: crypto.randomUUID(),
        source,
        enabled: true,
        label: defaultLabel(target ?? preferred),
        calendarColor: calendar && count ? (["violet","amber","rose","cyan"] as const)[(count-1)%4] : undefined,
        target: target ?? preferred,
        minutes: localTokenSources.includes(source) || driveSources.includes(source) || ["toggl","clockify","wakatime","rescuetime"].includes(source) ? 0 : 15,
      },
  );
  const [remember, store] = useState(false);
  const [replace, setReplace] = useState(!row || row.auth === "needed");
  const [publicAccess, setPublicAccess] = useState(false);
  const [token, enter] = useState("");
  const ms = source === "microsoft" || source === "outlook" || source === "oneDrive";
  const delegated = ms || googleSource(source);
  const provider = ms ? "Microsoft" : "Google";
  const [device, signIn] = useState(delegated && (row ? !!row.renewing : initialSignIn));
  const [grant, approve] = useState<string>();
  const [trelloKey, appKey] = useState("");
  const info = catalog[source];
  const verify = requestedCheck || (row && ["codex", "claude", "hermes", "openclaw"].includes(source)
    && (!row.data || !!row.error || !!waitingForLocalData(row)));
  const auth = supportsToken.includes(source) && !data.preview;
  const protectedRepository = !!(row && repository && row.auth !== "none");
  const recovery = !!repository || monitoringSource(source);
  const revision = row?.configRevision;
  const savedRow = row && data.sources.find((s) => s.config.id === row.config.id);
  const changed = row && (!savedRow || savedRow.configRevision !== revision ||
    (recovery && savedRow.auth !== row.auth) ||
    (!revision && JSON.stringify(savedRow.config) !== JSON.stringify(row.config)));
  const conflict = useRef<HTMLElement>(null);
  useEffect(() => {
    // The failed submit button is replaced. Keep recovery in view without
    // focusing a destructive action that a second Enter could trigger.
    if (changed && error) conflict.current?.focus();
  }, [changed, error]);
  const patch = (p: Partial<Config>) => change({ ...config, ...p });
  const patchGitlab = (gitlabTracking: Config["gitlabTracking"]) => {
    if (error === gitlabTitleError) setError("");
    patch({ gitlabTracking });
  };
  const displayName = choiceLabel && !labelEdited.current ? choiceLabel : config.label;
  async function submit() {
    const normalized = { ...config, label: displayName.trim(), target: config.target.trim() };
    if (source === "gitlab" && normalized.gitlabTracking) {
      const title = normalized.gitlabTracking.title?.trim();
      if (title && !gitlabTitle.safeParse(title).success)
        return setError(gitlabTitleError);
      normalized.gitlabTracking = { milestones: normalized.gitlabTracking.milestones, title: title || undefined };
    }
    if (changed)
      return setError("This connection changed. Close settings and review its access again.");
    if (recovery && row) {
      if (replace && protectedRepository && !publicAccess && !token.trim())
        return setError("Enter a replacement token or choose public access.");
    }
    if (repository && !row && /^(?:https:\/\/|git@|ssh:\/\/)/i.test(normalized.target)) {
      const canonical = canonicalRepository(normalized.target);
      if (!canonical.startsWith(repository + "/"))
        return setError("Use a " + repository + " repository address without credentials or URL parameters.");
      normalized.target=canonical.slice(repository.length+1);
    }
    if (source==="clockify" && !row) {
      normalized.target=normalized.target.toLowerCase();
      const id=/^https:\/\/app\.clockify\.me\/workspaces\/([a-f0-9]{24})(?:\/settings)?\/?$/.exec(normalized.target);
      if (id) normalized.target=id[1];
    }
    let selected: CalendarPick | undefined;
    if (secondary && mode === "manual") {
      const id = manualGoogleId.safeParse(pick && "googleId" in pick ? pick.googleId.trim() : "");
      if (!id.success) return setError("Enter a Google calendar ID from Integrate calendar. For an email address, choose from the list instead.");
      selected = {googleId:id.data};
    } else if (listing) {
      if (!pick || !("choice" in pick)) return setError("Load your calendars and choose one to read.");
      selected = pick;
    }
    if (!row && !secondary && configured(normalized.target) && !metricSource(source))
      return setError("This source is already connected. Open its settings under Your connections.");
    if (["jira", "notion", "bitbucket", "paperclip"].includes(source))
      normalized.target = normalized.target.toLowerCase();
    if (source === "notion" && /^[a-f0-9]{32}$/.test(normalized.target))
      normalized.target = normalized.target.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
    if (metricSource(source) && !metricPath.safeParse(normalized.metricPath).success)
      return setError("Use simple field names separated by dots. Array indexes start at zero.");
    if (!connectionInfo.safeParse(normalized).success)
      return setError(
        source === "weather"
          ? "Enter latitude, longitude with up to 5 decimal places."
          : "Check the label and target format. Enter just the requested name or ID.",
      );
    if (device && replace && !grant) return setError("Finish " + provider + " sign-in first.");
    if (auth && replace && !device && needsToken.includes(source) && !token.trim())
      return setError(source === "rescuetime" ? "Enter your personal RescueTime API key." : "Enter your API token.");
    if (source === "trello" && replace && !trelloKey.trim()) return setError("Enter your Trello app key.");
    const credential = publicAccess ? "" : source === "trello" ? trelloKey.trim() + ":" + token.trim() : token.trim();
    const ok = await send(
      row && !replace
        ? { action: "edit", config: normalized, expectedRevision: revision, verify: verify && config.enabled ? true : undefined }
        : {
            action: "connect",
            expectedRevision: row ? revision : null,
            config: normalized,
            calendar: selected,
            grant: device ? grant : undefined,
            token: device ? undefined : credential || undefined,
            remember: !publicAccess && (device || !!credential) && remember,
          },
    );
    if (ok) saved(normalized.id);
  }
  const guidedCodex = guided && source === "codex";
  const connectionName = (
        <label>
          Connection name
          <input
            required
            maxLength={64}
            value={displayName}
            onInvalid={(e) => {
              const options = e.currentTarget.closest("details");
              if (options) options.open = true;
            }}
            onChange={(e) => { labelEdited.current = true; patch({ label: e.target.value }); }}
          />
        </label>
  );
  const localOptions = (
    <>
        {source === "codex" && (
          <>
            <label className="st-check">
              <input
                type="checkbox"
                checked={!!config.breakdown}
                onChange={(e) => patch({ breakdown: e.target.checked })}
              />
              Include local token details
            </label>
            <small>
              Scans the end of up to 128 recent local session files. Only input, output, cache and reasoning
              counts matching the session total leave the reader. These files can contain private text. No
              messages are saved or sent.
            </small>
          </>
        )}
        {source === "claude" && (
          <>
            <label className="st-check">
              <input type="checkbox" checked={!!config.subagents}
                onChange={(e) => patch({ subagents: e.target.checked })} />
              Include subagent logs
            </label>
            <small>Also count assistant usage from local session subagent files. No prompts are saved.</small>
          </>
        )}
        {["codex", "hermes", "claude"].includes(source) && (
          <>
            <label className="st-check">
              <input type="checkbox" checked={!!config.pathMatching}
                onChange={(e) => patch({ pathMatching: e.target.checked })} />
              Match project folders
            </label>
            <small>Compare local folder and repository fingerprints for attribution. Full paths stay on this machine.</small>
          </>
        )}
    </>
  );
  const refreshControl = source === "rescuetime" ? (
    <small>Manual refresh only · The past 14 days in RescueTime, excluding today.</small>
  ) : (
        <label>
          Refresh while open
          <select
            value={config.minutes}
            onChange={(e) => patch({ minutes: +e.target.value as Config["minutes"] })}
          >
            <option value={0}>Manual</option>
            {[5, 15, 60].map((n) => (
              <option key={n} value={n}>
                Every {n} minutes
              </option>
            ))}
          </select>
        </label>
  );
  return (
    <Modal title={(row ? "Manage " : "Connect ") + providers[source]} busy={busy} close={close}>
      <SaveForm busy={busy}
        className="st-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        autoComplete="off"
      >
        {methods && <button className="st-link st-access-back" type="button" disabled={busy} onClick={methods}>
          <ChevronLeft size={15} aria-hidden /> Other ways to connect
        </button>}
        {guidedCodex && <small>Atlas reads session totals, models and folder names on this computer. Quota setup is separate.</small>}
        {!calendar && !guidedCodex && <div className="st-source-intro">
          <span className="st-badge">{connectionMethod(source)}</span>
          <strong>{info.body}</strong>
        </div>}
        {savedRow && (savedRow.error || savedRow.auth === "needed" || recovery) && <ReadingStatus row={savedRow} />}
        {savedRow?.config.enabled && config.enabled && !replace && !changed && savedRow.auth !== "needed" &&
          !data.preview && monitoringSource(source) && (
            <MonitorCheck row={savedRow} busy={busy}
              check={() => void send({ action: "refresh", id: savedRow.config.id, expectedRevision: revision, force: true })} />
          )}
        {isApiReader(source) ? (
          <ApiRecording source={source} target={config.target} note={info.note ?? ""}
            exportUsed={configured("")} recorderUsed={configured("recorder")}
            select={row ? undefined : (next) => {
              setError("");
              patch({target:next, ...(!labelEdited.current && {label:defaultLabel(next)})});
            }}
          />
        ) : !calendar && !guidedCodex && <p>
          {device
            ? provider +
              " sign-in can renew your read access while Atlas is running. You can disconnect it here."
            : info.note}
        </p>}
        {!auth && info.docs && <OutLink url={info.docs}>Provider guide</OutLink>}
        {!guidedCodex && (source === "codex" || source === "claude") && (
          <small>To see your subscription allowance, use AI quota setup in Integrations.</small>
        )}
        {!calendar && !guidedCodex && connectionName}
        {calendar && (
          <CalendarSelection config={config} source={source}
            adding={!row} hasPrimary={primary} pick={pick} choose={choose}
            mode={mode} select={next => {
              if (next === mode) return;
              approve(undefined);
              choose(undefined);
              setError("");
              setMode(next);
              if (!labelEdited.current) patch({label: providers[source] + (next !== "primary" && count ? " · " + (count + 1) : "")});
            }}/>
        )}
        {repository && !row && <small>Paste a repository URL or a project path. Leave out credentials, branches and query strings.</small>}
        {source === "codex" ? (
          <label>
            Session location
            <select
              disabled={!!row}
              value={config.target}
              onChange={(e) => patch({ target: e.target.value })}
            >
              <option disabled={!row && configured("cli")} value="cli">Codex CLI · .codex</option>
              <option disabled={!row && configured("desktop")} value="desktop">ChatGPT desktop · Linux</option>
            </select>
          </label>
        ) : (
          info.target && (
            <label>
              {info.target}
              <input
                data-focus
                disabled={!!row}
                required={source !== "hermes"}
                maxLength={256}
                spellCheck={false}
                autoComplete="off"
                value={config.target}
                onChange={(e) => patch({ target: e.target.value })}
              />
            </label>
          )
        )}
        {source === "clockify" && (
          <label>
            Clockify data region
            <select disabled={!!row} value={config.clockifyRegion ?? "api"}
              onChange={e=>patch({clockifyRegion:e.target.value as Config["clockifyRegion"]})}>
              {Object.entries(clockifyRegions).map(([key,name])=><option key={key} value={key}>{name}</option>)}
            </select>
          </label>
        )}
        {source === "paperclip" && (
          <>
            <label>
              Paperclip port
              <select
                disabled={!!row}
                value={config.paperclipPort ?? 3100}
                onChange={(e) => patch({ paperclipPort: e.target.value === "3101" ? 3101 : 3100 })}
              >
                <option value="3100">3100</option>
                <option value="3101">3101</option>
              </select>
            </label>
            <label className="st-check">
              <input
                type="checkbox"
                checked={!!config.paperclipCost}
                onChange={(e) => patch({ paperclipCost: e.target.checked })}
              />
              Read the 30-day company cost summary
            </label>
            <small>
              Reported separately on AI Usage so it doesn’t duplicate recorded sessions. Disconnect to clear
              this view.
            </small>
          </>
        )}
        {metricSource(source) && (
          <>
            <label>
              Numeric field
              <input
                required
                type="text"
                maxLength={144}
                value={config.metricPath ?? ""}
                onChange={(e) => patch({ metricPath: e.target.value })}
                spellCheck={false}
                disabled={!!row}
              />
            </label>
            <small>
              Enter a key such as downloads or a nested path such as builds.0.duration. Choose a non-negative
              JSON number. Use a separate connection for each field.
            </small>
          </>
        )}
        {source === "notion" && (
          <>
            <label>
              Due date property
              <input
                maxLength={100}
                value={config.dateField ?? ""}
                onChange={(e) => patch({ dateField: e.target.value })}
              />
            </label>
            <label>
              Completion checkbox property
              <input
                maxLength={100}
                value={config.doneField ?? ""}
                onChange={(e) => patch({ doneField: e.target.value })}
              />
            </label>
            <small>Leave blank to include all titled pages, without dates or completion filtering.</small>
          </>
        )}
        {source === "codex" && <CodexTracking config={config} original={row?.config} patch={patch} />}
        {!calendar && refreshControl}
        {auth && (
          <>
            {row && (row.auth !== "needed" || recovery) && (
              <label className="st-check">
                <input
                  type="checkbox"
                  checked={replace}
                  onChange={(e) => {
                    setReplace(e.target.checked);
                    if (recovery) {
                      enter("");
                      store(false);
                      setPublicAccess(false);
                    }
                    approve(undefined);
                    setError("");
                  }}
                />
                Change access
              </label>
            )}
            {row && <small>Change access to switch accounts or replace credentials. Saving new access replaces the old sign-in.</small>}
            {replace && (
              <>
                {source === "trello" && (
                  <label>
                    Trello app key
                    <input
                      type="password"
                      autoComplete="new-password"
                      spellCheck={false}
                      required
                      value={trelloKey}
                      maxLength={128}
                      onChange={(e) => appKey(e.target.value)}
                    />
                  </label>
                )}
                {delegated && (
                  <Segments
                    label={provider + " access"}
                    values={{ token: "API token", device: provider + " sign-in" }}
                    value={device ? "device" : "token"}
                    select={(v) => {
                      if ((v === "device") === device) return;
                      signIn(v === "device");
                      store(false);
                      if (listing) choose(undefined);
                      enter("");
                      approve(undefined);
                      setError("");
                    }}
                  />
                )}
                {protectedRepository && (
                  <label className="st-check">
                    <input type="checkbox" checked={publicAccess} onChange={(e) => {
                      setPublicAccess(e.target.checked);
                      enter("");
                      store(false);
                      setError("");
                    }} />
                    Switch to public access without a token
                  </label>
                )}
                {publicAccess ? (
                  <small>Reconnecting will remove saved access here. Only public repository data can be read.</small>
                ) : device && delegated ? (
                  <ProviderSignIn key={mode} source={source} connection={config.id}
                    expectedRevision={row ? revision : null}
                    calendarList={listing && source === "googleCalendar"}
                    grant={flow => { approve(flow); if (listing) choose(undefined); }}/>
                ) : (
                  <label>
                    {source === "rescuetime" ? "RescueTime API key" : "API token"}{!needsToken.includes(source) && !protectedRepository && " (optional)"}
                    <input
                      type="password"
                      autoComplete="new-password"
                      spellCheck={false}
                      value={token}
                      minLength={6}
                      maxLength={8192}
                      onChange={(e) => { enter(e.target.value); if (listing) choose(undefined); }}
                    />
                  </label>
                )}
                {listing && (
                  <CalendarList source={source} connection={config.id}
                    token={device ? undefined : token} grant={device ? grant : undefined}
                    pick={pick} choose={choose}/>
                )}
                {localTokenSources.includes(source) && (
                  <small>
                    Only use this on your own computer while the local service is running. Your token is sent
                    over loopback HTTP. Automatic refresh repeats the request.
                  </small>
                )}
                {!publicAccess && (!repository || !!token.trim()) && data.secureStorage && !localTokenSources.includes(source) && (
                  <label className="st-check">
                    <input type="checkbox" checked={remember} onChange={(e) => store(e.target.checked)} />
                    Remember with OS encryption
                  </label>
                )}
                {!publicAccess && <small>
                  {repository && !token.trim()
                    ? protectedRepository ? "Use a replacement token or switch to public access." : "Leave blank for public access."
                    : remember
                    ? "Stored encrypted on this computer."
                    : "Access ends when Atlas stops. Closing a browser tab leaves the local server running."}
                </small>}
                {info.docs && <OutLink url={info.docs}>Provider settings and access</OutLink>}
              </>
            )}
          </>
        )}
        {calendar && <>
          {connectionName}
          {refreshControl}
          <CalendarDisplay config={config} change={patch} selected={secondary || !!config.target}/>
        </>}
        {source === "copilot" && (
          <label className="st-check">
            <input
              type="checkbox"
              checked={!!config.previousMonth}
              onChange={(e) => patch({ previousMonth: e.target.checked })}
            />
            Read the previous month instead of the current month
          </label>
        )}
        {source === "gitlab" && <>
          <label className="st-check">
            <input type="checkbox" checked={!!config.gitlabTracking}
              onChange={e => patchGitlab(e.target.checked ? { milestones: false } : undefined)} />
            Verify project and show recent commits
          </label>
          <small>Check the GitLab project ID and read up to eight default-branch commits. Disconnect before switching projects.</small>
          {config.gitlabTracking && <>
            <label className="st-check">
              <input type="checkbox" checked={config.gitlabTracking.milestones}
                onChange={e => patchGitlab({ milestones: e.target.checked })} />
              Count visible milestone issues
            </label>
            {config.gitlabTracking.milestones && <>
              <label>Exact milestone title (optional)
                <input maxLength={120} value={config.gitlabTracking.title ?? ""} aria-invalid={error === gitlabTitleError}
                  placeholder="All assigned milestones"
                  onChange={e => patchGitlab({ milestones: true, title: e.target.value })} />
              </label>
              <small>Count up to 500 visible issues in this project, excluding tasks and merge requests. Narrow by title if needed. Atlas sends this filter to GitLab. Choose the milestone in Projects after saving.</small>
            </>}
          </>}
        </>}
        {(source === "todoist" || source === "github") && (
          <>
            <label className="st-check">
              <input
                type="checkbox"
                checked={!!config.reviewClosed}
                onChange={(e) => patch({ reviewClosed: e.target.checked })}
              />
              Check recent completions
            </label>
            <small>
              Look back up to 30 days for{" "}
              {source === "todoist" ? "completed tasks" : "issues marked completed and merged pull requests"}.
              Review matches in Tasks → Connected. You decide which copies to complete locally. Atlas never
              changes the source.
            </small>
          </>
        )}
        {guidedCodex ? (
          <details className="st-fold">
            <summary>More options</summary>
            <div className="st-stack">
              {connectionName}
              {localOptions}
            </div>
          </details>
        ) : localOptions}
        {source === "hermes" && (
          <>
            <label className="st-check">
              <input
                type="checkbox"
                checked={!!config.intervals}
                onChange={(e) =>
                  patch({ intervals: e.target.checked, intervalDetails: e.target.checked ? config.intervalDetails : undefined })
                }
              />
              Measure token changes between checks
            </label>
            <small>
              Keep hashed session counters and up to 500 intervals on this device. Review them under AI Usage.
              Turning this off clears this history here. Existing local backups stay intact.
            </small>
            {config.intervals && (
              <>
                <label className="st-check">
                  <input
                    type="checkbox"
                    checked={!!config.intervalDetails}
                    onChange={(e) => patch({ intervalDetails: e.target.checked })}
                  />
                  Keep session breakdowns
                </label>
                <small>
                  Save up to 1,024 increases with hashed session IDs. Projects come from current matches.
                  Turn this off and save to clear breakdowns. Interval totals, project assignments and existing backups remain.
                </small>
              </>
            )}
          </>
        )}
        {source === "hermes" && (
          <>
            <label className="st-check">
              <input type="checkbox" checked={!!config.executionLog}
                onChange={(e) => patch({ executionLog: e.target.checked })} />
              Read Hermes execution history
            </label>
            <small>Include up to 500 outcomes and durations from this profile’s cron/executions.db when available. The log stays in memory. It takes precedence over locally observed results.</small>
          </>
        )}
        {canRetainHistory(source) && (
          <>
            <label className="st-check">
              <input
                type="checkbox"
                checked={!!config.history}
                onChange={(e) => patch({ history: e.target.checked })}
              />
              Keep local result history
            </label>
            <small>
              Store up to 500 observed{" "}
              {metricSource(source) ? "readings" : source === "site" ? "checks" : "job results with available timings"} for this
              connection. Turning this off clears its active history. Older local backups stay intact.
            </small>
          </>
        )}
        {row && (
          <label className="st-check">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => patch({ enabled: e.target.checked })}
            />
            Enable connection
          </label>
        )}
        {changed && error ? (
          <>
            <ErrorLine error="This connection changed. Review it again." />
            <footer ref={conflict} tabIndex={-1} className="st-actions">
              <button type="button" className="st-link" onClick={close}>Close</button>
              {savedRow && savedRow.config.source === source && (
                <button type="button" className="st-btn primary" onClick={() => reload(savedRow)}>
                  Discard draft and reload
                </button>
              )}
            </footer>
          </>
        ) : <FormActions
          busy={busy}
          error={error}
          removeLabel="Disconnect"
          message={"Remove this connection, its saved access and its local history? Copied items and existing backups stay. Revoke provider access separately."+
           (["codex","hermes","agentFeed","openai","anthropic","gemini","claude","cursor","openrouterFile","openclaw"].includes(source)?" Saved project rules and session links become inactive. Remove them under AI Usage → Tools → Project rules.":"")}
          remove={
            row
              ? async () => {
                  if (changed) return setError("This connection changed. Close settings and review it again.");
                  if (await send({ action: "remove", id: row.config.id, expectedRevision: revision })) close();
                }
              : undefined
          }
          save={!row ? "Connect and check" : replace ? "Reconnect" : verify && config.enabled ? "Save and check" : "Save changes"}
        />}
      </SaveForm>
    </Modal>
  );
}
function ConnectionPanel({ row: s, manage, recent, name, quota }: {
  row: Connection; manage: () => void; recent: boolean; name?: string;
  quota?: (provider: "codex" | "claude") => void;
}) {
  const { now, prefs } = useStudio();
  const status = sourceHealth(s, now, prefs.refresh);
  const marker = useRef<HTMLDivElement>(null);
  const waiting = useRetryGate(s);
  useEffect(() => {
    if (recent) marker.current?.focus();
  }, [recent, s.config.id]);
  const { send, busy, error } = useConnectionAction();
  const c = s.config,
    Icon = catalog[c.source].icon;
  const [open, show] = useState(false);
  return (
    <Panel
      title={name || c.label}
      className="st-source-card"
      icon={Icon}
      tools={
        <div className="st-tools">
          {c.enabled && s.auth !== "needed" && (
            <button
              className="st-icon"
              aria-label={"Refresh " + c.label}
              title={waiting ? "Waiting for the provider" : "Refresh now"}
              disabled={busy || waiting}
              onClick={() => void send({ action: "refresh", id: c.id, expectedRevision: s.configRevision, force: true })}
            >
              <RefreshCw size={16} className={busy ? "st-rotating" : ""} />
            </button>
          )}
          <button
            className="st-icon"
            disabled={busy}
            aria-label={"Manage " + c.label}
            title="Manage connection"
            onClick={manage}
          >
            <Settings2 size={16} />
          </button>
        </div>
      }
    >
      <div ref={marker} tabIndex={recent ? -1 : undefined}>
        <small>
          {[
            providers[c.source],
            isCalendarSource(c.source) ? (c.target ? "Selected calendar" : "Primary calendar") +
              (c.calendarVisible === false ? " · Hidden" : "") :
            c.source === "site" || c.source === "metricApi" ? "" :
            c.source === "oneDrive" ? "Drive …" + c.target.slice(-4) :
              c.source === "clockify" ? clockifyRegions[c.clockifyRegion ?? "api"] + " · Workspace …" + c.target.slice(-4) : c.target,
            c.metricPath,
            !c.enabled ? "" : status.minutes ? status.minutes + " min" : "Manual",
            s.auth === "session" ? "This session" : s.auth === "stored" ? "Encrypted access" : "",
            s.renewing ? (googleSource(c.source) ? "Google sign-in" : "Microsoft sign-in") : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </small>
        {s.data && <p>{!status.current && monitoringSource(c.source) ? "Last known · " : ""}{s.data.summary}</p>}
      </div>
      {s.data?.capacity && <CapacityDetails volumes={s.data.capacity} />}
      {c.source === "weather" && <OutLink url="https://open-meteo.com/">Weather data by Open-Meteo</OutLink>}
      {c.source === "site" && s.observations?.length ? (
        <details>
          <summary>Latest checks · {s.observations.length} recorded</summary>
          <div className="st-options">
            {s.observations.map((o) => (
              <div key={o.at} className="st-row">
                <small>{new Date(o.at).toLocaleString(undefined, { timeZone: calendarClock.zone })}</small>
                <span>
                  {o.result === "success"
                    ? "HTTP 2xx or 3xx"
                    : o.result === "failed"
                      ? "HTTP error"
                      : "Unknown"}
                </span>
              </div>
            ))}
          </div>
        </details>
      ) : null}
      {busy ? <p role="status">Checking source…</p> : <ReadingStatus row={s} />}
      {recent && !busy && status.state === "connected" && !status.notice && !waitingForLocalData(s) && (
        <small className="st-good" role="status">Read verified · {readingEvidence(s) || "This source returned a reading."}</small>
      )}
      <ConnectionDetails row={s} />
      <ErrorLine error={error} />
      <div className="st-tools st-bottom">
        {!c.enabled && <button className="st-link" onClick={manage}>Review paused source</button>}
        {s.auth === "needed" && (
          <button className="st-btn primary" onClick={manage}>
            Reconnect
          </button>
        )}
        {!!s.data?.items.length && (
          <button className="st-btn" onClick={() => show(true)}>
            Browse {counted(s.data.items.length, "item")}
          </button>
        )}
        {(s.data?.trackedTime || s.data?.codingTime || s.data?.rescueDays) && (
          <button className="st-btn" onClick={() => go("time")}>
            View in Time
          </button>
        )}
        {s.data?.company && (
          <button className="st-btn" onClick={() => go("agents")}>
            View directory
          </button>
        )}
        {s.data?.company?.costs && (
          <button className="st-link" onClick={() => go("usage")}>
            View company costs
          </button>
        )}
        {isCalendarSource(c.source) && (
          <button className="st-btn" onClick={() => go("integrations", "add-calendar:" + c.source)}>
            <Plus size={15} aria-hidden /> Add calendar
          </button>
        )}
        {s.data?.calendar && (
          <button className="st-btn" onClick={() => go("calendar")}>
            Open calendar
          </button>
        )}
        {!!s.data?.jobs.length && (
          <button className="st-btn" onClick={() => go("automations")}>
            Automations
          </button>
        )}
        {!!(s.usageSummary?.count ?? s.data?.usage.length) && (
          <button className="st-link" onClick={() => go("usage", usageOrigin(c.id))}>
            View usage
          </button>
        )}
        {quota && (c.source === "codex" || c.source === "claude") && (
          <button type="button" className="st-btn" onClick={() => quota(c.source === "claude" ? "claude" : "codex")}>
            {c.source === "claude" ? "Claude Code quota" : "Codex quota"}
          </button>
        )}
        {!!s.data?.reports.length && (
          <button className="st-link" onClick={() => go("projects")}>
            Review in Projects
          </button>
        )}
      </div>
      {open && s.data && (
        <Modal title={c.label} close={() => show(false)} wide>
          <div className="st-stack">
            <ReadingStatus row={s} />
            <SourceItems items={s.data.items.map((item) => ({ item, source: s }))} />
          </div>
        </Modal>
      )}
    </Panel>
  );
}
function BuiltIn({ quota, visible }: { quota: () => void; visible: ReturnType<typeof discovery> }) {
  const { workspace } = useStudio();
  const cal = useCalendarControl();
  const { codex, claude } = workspace.quotaSources;
  if (!visible.calendar && !visible.twin && !visible.quota) return null;
  return (
    <div className="st-tiles">
      {visible.calendar && <Panel title="Calendars" icon={CalendarDays}>
        <p>
          {workspace.preview
            ? "Import test iCalendar files. Subscriptions are available on local installs."
            : "Outlook, Google and other iCalendar feeds or .ics files."}
        </p>
        <small>{counted(cal.items.length + cal.linked.length, "calendar")}</small>
        <button className="st-btn st-bottom" onClick={() => cal.setSettings(true)}>
          Manage calendars
        </button>
        {cal.dialog}
      </Panel>}
      {visible.twin && <Panel title="Digital Twin" icon={Watch} className="st-source-twin">
        <p>{visible.brand ? wearables[visible.brand][1] : "Use an export, a companion file or manual readings."}</p>
        <HomeTwin companyId={workspace.id} launcher initialSource={visible.brand} />
      </Panel>}
      {visible.quota && <Panel title="AI quota" icon={Activity}>
        <p>
          {[codex ? "Codex" : "", claude ? "Claude Code" : ""].filter(Boolean).join(" · ") ||
            "Codex and Claude Code limits"}
        </p>
        <small>{workspace.preview ? "Private account access is disabled here." : "Check subscription limits and reset times."}</small>
        <button className="st-btn st-bottom" onClick={quota}>AI quota setup</button>
      </Panel>}
    </div>
  );
}

// Safe to embed in onboarding. Checking a source never navigates away from the calling flow.
export function ConnectionSetup({
  source, connectionId, target, close, onVerified, onImported, guided,
}: {
  source: Source;
  connectionId?: string;
  guided?: boolean;
  target?: string;
  close: () => void;
  onVerified?: (id: string) => void;
  onImported?: () => void;
}) {
  const query = useSources();
  const data = query.data;
  const [saved, inspect] = useState<string>();
  const [editId, edit] = useState(connectionId);
  const block = data && integrationBlock(source, data);
  const chosen = saved ?? editId;
  const row = data?.sources.find((s) => s.config.source === source && (
    chosen ? s.config.id === chosen : target !== undefined ? s.config.target === target :
      isCalendarSource(source) ? !s.config.target : !catalog[source].target || (source === "hermes" && !s.config.target)
  ));
  if (data?.preview && block && !chosen && isCalendarSource(source))
    return <ProviderAccess source={source} preview secure={false} close={close} imported={onImported}/>;
  if (!data || block || (chosen && !row)) return (
    <Modal title={"Connect " + providers[source]} close={close}>
      <div className="st-stack">
        <Load query={query} />
        {block ? (
          <>
            <strong>{block}</strong>
            <p>{catalog[source].body}</p>
            <small>{data?.preview ? "Private accounts and local files are disabled in this isolated preview." : catalog[source].note}</small>
          </>
        ) : data && <p role="status">This connection is no longer available. Review your saved sources in Integrations.</p>}
        <button type="button" className="st-btn" onClick={close}>Back</button>
      </div>
    </Modal>
  );
  if (saved && row)
    return <VerifiedRead row={row} close={close} onVerified={onVerified}
      edit={() => { edit(saved);inspect(undefined); }} />;
  return <Edit key={row?.config.id ?? source} source={source} row={row} target={target}
    data={data} close={close} saved={inspect} verify guided={guided} onImported={onImported} />;
}

const recommended: Source[] = ["codex", "claude", "hermes", "openclaw", "github", "todoist", "googleCalendar", "outlook"];
const sorted = [...recommended, ...connectors.filter((k) => !recommended.includes(k))
  .sort((a,b) => providers[a].localeCompare(providers[b]))];

type Selection = { source: Source; target?: string; row?: Connection };
const importButtons = {markdown:"Import Markdown note", tasks:"Open task files", time:"Import work time", usage:"Import usage", costs:"Review organization costs"};

export function IntegrationPage({ detail }: { detail: string }) {
  const query = useSources(), data = query.data;
  useConnectionVersion(true);
  const [chosen, set] = useState<Selection>();
  const [review, showReview] = useState(false);
  const [file, importFile] = useState<ImportId>();
  const [quota, showQuota] = useState<"codex" | "claude" | false>(false);
  const target = connectors.find((s) => detail === "catalog:" + s);
  const connect = connectors.find((s) => detail === "connect:" + s);
  const linked = data?.sources.find((s) => "manage:" + s.config.id === detail);
  const additional = connectors.find(s => isCalendarSource(s) && detail === "add-calendar:" + s);
  const draft = chosen ?? (linked ? { source: linked.config.source, row: linked }
    : additional && data && !integrationBlock(additional, data) ? { source: additional } : undefined);
  const [group, select] = useState<Category>("all");
  const [filter, search] = useState(target ? providers[target] : detail === "calendar" ? "Calendar" : "");
  const [status, choose] = useState<"all"|"action"|"paused">("all");
  const [recent, focus] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const { prefs, now, homeSuggestions } = useStudio();
  const configured = data?.sources ?? [];
  const names = originNames(configured);
  const defaults = group==="all" && !filter.trim();
  const found=discovery(filter,group);
  const match=(key: Source,name?:string)=>found.service(key,providers[key],catalog[key],connectionMethod(key),name);
  const matching=configured.filter(s=>match(s.config.source,s.config.label));
  const attention=matching.filter((s) => sourceHealth(s,now,prefs.refresh).needsAction);
  const paused=matching.filter((s) => !s.config.enabled);
  const shown = status === "action" ? attention : status === "paused" ? paused : matching;
  const entries = sorted.filter(key=>match(key));
  const total = entries.length + found.manual.length + Number(found.calendar)+Number(found.twin)+Number(found.quota);
  function reset(){
    search("");
    select("all");
    choose("all");
    input.current?.focus();
  }
  function openFile(key:ImportId){
    if(key==="markdown")go("notes","markdown");
    else if(key==="tasks")go("tasks","files");
    else importFile(key);
  }
  function close() {
    set(undefined);
    showQuota(false);
    if (detail) go("integrations");
  }
  function card(source: Source) {
    if (!data) return;
    const info = catalog[source], Icon = info.icon;
    const reason = integrationBlock(source, data);
    const existing = configured.find((s) => s.config.source === source);
    const single = !!existing && !isCalendarSource(source) && !info.target &&
      ((source !== "codex" && !isApiReader(source)) ||
        configured.filter(s => s.config.source === source).length >= 2);
    return (
      <article key={source} className="st-provider">
        <Icon size={18} aria-hidden />
        <div className="st-provider-main">
          <h3>{providers[source]}</h3>
          <small>{connectionMethod(source)}</small>
        </div>
        <button className="st-btn" type="button"
          aria-label={(reason ? "About" : single ? "Settings" : "Connect") + " " + providers[source]}
          onClick={() => reason ? go("integrations", "connect:" + source) : set({ source, row: single ? existing : undefined })}>
          {reason ? "Details" : single ? <><Settings2 size={15} aria-hidden /> Settings</> : <><Plus size={15} aria-hidden /> Connect</>}
        </button>
        <p>{info.body}</p>
        {reason && <small>{reason}</small>}
      </article>
    );
  }
  const files=found.manual.map(key=>(
    <article key={key} className="st-provider">
      <FileCheck size={18} aria-hidden />
      <div className="st-provider-main"><h3>{imports[key].title}</h3><small>{key==="costs"?"On this device":"Manual file import"}</small></div>
      <button className="st-btn" type="button" aria-label={importButtons[key]} onClick={()=>openFile(key)}>
        {key==="costs"?"Review":key==="tasks"?"Open":"Import"}
      </button>
      <p>{imports[key].body}</p>
    </article>
  ));
  const other = entries.filter((s) => !recommended.includes(s));
  return (
    <>
      <Title help icon={PlugZap} title="Integration Center" tools={
        <div className="st-tools">
          <SetupActions compact />
          <button type="button" className="st-link" onClick={() => openGuide("integrations")}><BookOpen size={16} aria-hidden /> Connection guide</button>
          <span className="st-badge"><LockKeyhole size={14} aria-hidden /> Read-only sources</span>
        </div>
      }>
        Choose what Atlas can read. Disconnecting a source clears its snapshot. Copied items stay local.
      </Title>
      <Load query={query} />
      {data && (
        <>
          {data.preview && <p className="st-warn">Isolated preview · Private accounts and host files are disabled. Use public or non-sensitive test data only.</p>}
          {prefs.refresh === "manual" && <small>Manual refresh is active for this device.</small>}
          <div className="st-finder" role="search" aria-label="Integration catalog">
            <div className="st-search">
              <Search size={16} aria-hidden />
              <input ref={input} type="search" value={filter} maxLength={100} onChange={(e) => {search(e.target.value);choose("all");}}
                aria-label="Find integration" placeholder="Find an integration…" />
            </div>
            <Segments label="Categories" value={group} select={g=>{select(g);choose("all");}} values={categories}/>
            <select aria-label="Integration category" value={group} onChange={e=>{select(e.target.value as Category);choose("all");}}>
              {Object.entries(categories).map(([id,name])=><option key={id} value={id}>{name}</option>)}
            </select>
          </div>
          {!defaults && (total>0||matching.length>0) && <div className="st-between">
            <small role="status">{counted(total,"setup option")}{!target&&matching.length>0&&" · "+counted(matching.length,"saved connection")}</small>
            <button type="button" className="st-link" onClick={reset}>Clear filters</button>
          </div>}
          {!target && defaults && <PendingTools data={data}/>}
          {!target && matching.length > 0 && (
            <>
              <div className="st-between">
                <div className="st-tools">
                  <h2>Your connections</h2>
                  <button type="button" className="st-link" onClick={()=>showReview(true)}>Review connections</button>
                  {defaults&&homeSuggestions}
                </div>
                <Segments label="Connection status" value={status} select={choose}
                  values={{ all: "All " + matching.length, action: "Needs attention " + attention.length, paused: "Paused " + paused.length }} />
              </div>
              <div className="st-tiles st-source-grid">
                {shown.map((s) => (
                  <ConnectionPanel key={s.config.id} row={s} recent={s.config.id === recent} name={names.get(usageOrigin(s.config.id))}
                    quota={data.preview ? undefined : showQuota}
                    manage={() => set({ source: s.config.source, row: s })} />
                ))}
                {!shown.length && <small role="status">{status === "paused" ? "No paused connections." : "No connections need attention."}</small>}
              </div>
            </>
          )}
          {!target && defaults && <InboxReports />}
          {target && <button className="st-link" onClick={() => go("integrations")}>Show all connections and reports</button>}
          <BuiltIn visible={found} quota={() => showQuota(found.quotaSource)} />
          {!target && defaults && <DetectSources data={data} connect={(source, target, id) =>
            set({source,target,row: configured.find((s) => s.config.id === id)})} />}
          {defaults ? (
            <>
              <h2>Recommended</h2>
              <div className="st-catalog">{recommended.map(card)}</div>
              <h2>Use a file</h2>
              <div className="st-catalog">{files}</div>
              <h2>More integrations</h2>
              <div className="st-catalog">{other.map(card)}</div>
            </>
          ) : entries.length || files.length ? <div className="st-catalog">{entries.map(card)}{files}</div>
            : !total && (target||!matching.length) && <Empty icon={PlugZap} title="No integrations match" action={<button className="st-btn"
              onClick={reset}>Clear filters</button>} />}
          {review && !draft && !connect && <ConnectionReview rows={configured} names={names} close={()=>showReview(false)}
            manage={row=>{showReview(false);set({source:row.config.source,row});}}/>}
          {file === "time" && <TimeImport close={()=>importFile(undefined)} />}
          {file === "costs" && <CostReports close={()=>importFile(undefined)} />}
          {file === "usage" && <UsageImport close={()=>importFile(undefined)} />}
          {(quota || detail === "quota") && <QuotaSetup initial={quota || found.quotaSource} close={close} />}
          {connect && <ConnectionSetup key={connect} source={connect} close={close} />}
          {draft && <Edit key={draft.row?.config.id ?? draft.source} {...draft} data={data} close={close} saved={(id) => {
            choose("all");
            focus(id);
            close();
          }}/>}
        </>
      )}
    </>
  );
}
