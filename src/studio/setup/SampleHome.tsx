import { useState } from "react";
import { IsRestoringProvider, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Activity, CalendarDays, StickyNote, Timer } from "lucide-react";
import { cardMap, type CardId } from "@shared/cards";
import { taskMeta, type Todos } from "@shared/todos";
import { defaults } from "@shared/wearables";
import { yearProgress } from "../../lib/atlas-home";
import { calendarClock } from "../../lib/zoned";
import { Trend } from "../../components/home/AiQuota";
import { CustomWidget } from "../../components/home/CustomWidget";
import { renderHomeGrid } from "../../components/home/HomeLayout";
import type { Layout } from "../../components/home/home-layout";
import { blank, HomeProjects } from "../../components/home/HomeProjects";
import { HomeTodos } from "../../components/home/HomeTodos";
import { MetricRow } from "../../components/home/HomeTwin";
import { HomeTwinFigure } from "../../components/home/HomeTwinFigure";
import type { State } from "../../components/home/twin-store";
import { LocalClock } from "../../components/home/UtilityWidgets";
import { useChoices } from "../../components/home/widget-options";
import { Card, Dial, Row } from "../Card";
import { useStudio } from "../state";

// Keep illustrative content in this module only. No proposal, connection,
// saved settings or workspace records enter the sample tree.
const launch = "Orbit release";
const guide = "Field guide";
const kit = "Design kit";
const examples: Record<Exclude<CardId, "automationGauge" | "goalGauge">, [string, string][]> = {
  status: [
    ["Atlas", "Connected"],
    ["Processor", "12%"],
    ["Memory", "6.4 / 16 GB"],
    ["Storage", "38% used"],
  ],
  activity: [
    ["Release build passed", "6 min ago"],
    ["Updated the field guide", "28 min ago"],
    ["Morning review", "1 hr ago"],
  ],
  insight: [["You finished 18 tasks this week, 5 more than last week.", ""]],
  trajectory: [
    [launch, "75%"],
    ["Release notes", "Up next"],
    ["Launch", "In 4 days"],
  ],
  agents: [
    ["Hermes", "2 runs"],
    ["Code review", "4 runs"],
  ],
  usage: [
    ["Codex", "1.2M tokens"],
    ["Claude Code", "640K tokens"],
    ["Hermes", "180K tokens"],
  ],
  budget: [
    ["Monthly estimate", "$38 / $100"],
    ["Remaining", "$62"],
  ],
  builds: [
    ["Orbit desktop", "Passed"],
    ["Docs site", "Passed"],
    ["Design kit", "v1.4"],
  ],
  reviews: [
    ["Keyboard shortcuts", "#42"],
    ["Offline sync", "#37"],
  ],
  services: [
    ["Documentation", "Online"],
    ["Build server", "Online"],
  ],
  habits: [
    ["Morning review", "Done"],
    ["Deep work", "10:00"],
    ["Walk outside", "16:00"],
  ],
  week: [
    ["This week", "14 / 20 h"],
    [launch, "9 h"],
    [guide, "5 h"],
  ],
  bookmarks: [
    ["Release checklist", "Docs"],
    ["Orbit issues", "GitHub"],
  ],
  counters: [
    ["Books read", "7 / 12"],
    ["Demos recorded", "4 / 6"],
  ],
  notes: [
    ["Review notes", "Pinned"],
    ["Offline mode ideas", "Today"],
  ],
  briefing: [
    ["Tasks for today", "3"],
    ["Next meeting", "Design review"],
    ["Release", "In 4 days"],
  ],
  jobs: [
    ["Daily digest", "Sent"],
    ["Run tests", "Passed"],
    ["Sync docs", "14:30"],
  ],
  zones: [
    ["London", "10:30"],
    ["Tokyo", "19:30"],
  ],
  milestones: [
    ["Desktop build", "Done"],
    ["Release notes", "Today"],
    ["Launch", "In 4 days"],
  ],
  focusQueue: [
    ["Polish release notes", "25 min"],
    ["Review shortcuts", "15 min"],
  ],
  resources: [
    ["Processor", "12%"],
    ["Memory", "6.4 / 16 GB"],
    ["Disk", "38%"],
  ],
  network: [
    ["Wi-Fi", "Connected"],
    ["Last check", "24 ms"],
  ],
  uptime: [
    ["Docs site", "100%"],
    ["API", "99.9%"],
  ],
  docker: [
    ["orbit-web", "Running"],
    ["orbit-db", "Running"],
  ],
  backups: [
    ["Workspace", "Verified"],
    ["Last backup", "2 hours ago"],
  ],
  weather: [
    ["Amsterdam", "17 °C"],
    ["Partly cloudy", "12° – 19°"],
  ],
  storage: [
    ["Available", "310 GB"],
    ["Used", "190 / 500 GB"],
  ],
  health: [
    ["Body Battery", "84 / 100"],
    ["Resting heart rate", "54 bpm"],
  ],
  sleep: [
    ["Last night", "7h 48m"],
    ["7-day average", "7h 32m"],
  ],
  output: [
    ["Tasks completed", "18"],
    ["Routine check-ins", "12"],
  ],
  distribution: [
    [launch, "1 task"],
    [guide, "1 task"],
    [kit, "1 task"],
  ],
  commits: [
    ["Add keyboard shortcuts", "6 min ago"],
    ["Update screenshots", "1 hr ago"],
  ],
  focusStats: [
    ["Today", "3 sessions"],
    ["Focused time", "1h 15m"],
  ],
  stopwatch: [[launch, "00:18:42"]],
  customA: [["Reading goal", "7 / 12"]],
  customB: [["Launch countdown", "4 days"]],
  customC: [["Weekly distance", "18 km"]],
  customD: [["Review checklist", "3 / 5"]],
  serverMonitor: [
    ["API", "Healthy"],
    ["Worker", "Healthy"],
  ],
  cloudStorage: [
    ["Drive", "12 / 50 GB"],
    ["OneDrive", "36 / 100 GB"],
  ],
};

function SampleCard({ id }: { id: CardId }) {
  if (id === "automationGauge") return <Dial widget={id} percent={80} value="5" detail="4 active" />;
  if (id === "goalGauge") return <Dial widget={id} percent={75} value="75%" detail="Launch" />;
  return (
    <Card id={id} page="home">
      {examples[id].map(([title, value]) =>
        value ? (
          <Row key={title} title={title}>
            {value}
          </Row>
        ) : (
          <p key={title}>{title}</p>
        ),
      )}
    </Card>
  );
}

function SampleTwin({ now }: { now: number }) {
  const [view] = useChoices("twin");
  const day = calendarClock.day(now);
  const state: State = {
    pose: "confident",
    paused: true,
    imperial: false,
    pins: defaults("garmin"),
    data: {
      source: "garmin",
      sample: true,
      updated: now,
      rows: {
        sleepMinutes: { day, value: 468 },
        bodyBattery: { day, value: 84 },
        stress: { day, value: 27 },
        restingHeartRate: { day, value: 54 },
      },
    },
  };
  return (
    <section className="home-panel tw">
      <div className="tw-top">
        <h2>Your Digital Twin</h2>
      </div>
      <div className="tw-grid" data-view={view}>
        {view !== "metrics" && (
          <div className="tw-stage" data-motion="false">
            <div className="tw-orbits">
              <i />
              <i />
            </div>
            <HomeTwinFigure running={false} />
          </div>
        )}
        {view !== "figure" && (
          <div className="tw-status">
            <h3>Personal status</h3>
            <div className="tw-rows">
              {state.pins.map((id) => (
                <button key={id} type="button" aria-disabled="true">
                  <MetricRow state={state} id={id} />
                </button>
              ))}
            </div>
            <div className="tw-bottom">Sample readings</div>
          </div>
        )}
      </div>
    </section>
  );
}

function SampleQuota({ now }: { now: number }) {
  const choices = useChoices("quota");
  const used = choices[0] === "used";
  const points = [
    6, 8, 8, 18, 19, 19, 26, 34, 34, 36, 36, 42, 42, 44, 54, 57, 57, 64, 67, 67, 69, 73, 73, 82, 86, 87, 2, 4,
    4, 11, 12, 12, 17, 18, 22, 24, 24, 28,
  ];
  const rows = points.map((value, i) => ({
    at: now - (points.length - 1 - i) * 7200000,
    used: value,
    minutes: 10080,
  }));
  const last = points[points.length - 1];
  return (
    <section className="home-panel aq">
      <header className="home-panel-heading">
        <h2>
          <Activity size={16} /> AI quota
        </h2>
        <small>Weekly</small>
      </header>
      <div className="aq-value">
        <strong>{used ? last : 100 - last}%</strong> {used ? "used" : "remaining"}
      </div>
      {!choices.includes("chart:off") && <Trend rows={rows} used={used} details={false} />}
    </section>
  );
}

// Only the native Tasks and Projects widgets need a query result. Give them
// a disposable, unsubscribed cache. No samples enter the app's query client.
function sampleClient(id: string, now: number) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const day = calendarClock.day(now);
  const at = new Date(now).toISOString();
  const tasks: [string, string, number][] = [
    [launch, "Polish release notes", 25],
    [guide, "Review shortcuts", 15],
    [kit, "Export the icon set", 20],
    [launch, "Run desktop checks", 0],
    [launch, "Test offline mode", 0],
    [launch, "Build installer", 0],
    [guide, "Update screenshots", 0],
    [kit, "Choose type scale", 0],
    [kit, "Check contrast", 0],
  ];
  const todos: Todos = {
    revision: 0,
    projects: [launch, guide, kit].map((name) => ({
      ...blank(name),
      ...(name === kit ? { color: "sunset" as const } : {}),
    })),
    items: tasks.map(([project, title, minutes], i) => ({
      id: "00000000-0000-4000-8000-00000000000" + i,
      title,
      project,
      dueDate: day,
      createdAt: at,
      completedAt: minutes ? null : at,
      meta: taskMeta.parse({ planned: day, minutes }),
    })),
  };
  client.setQueryData(["atlas-home", "todos", id], todos);
  return client;
}

export function SampleHome({ layout }: { layout: Layout }) {
  const {
    workspace: { id },
    now,
    timeZone,
  } = useStudio();
  const [client] = useState(() => sampleClient(id, now));
  const progress = yearProgress(now, timeZone);
  const nodes = {
    ...cardMap((id) => <SampleCard id={id} />),
    clock: <LocalClock />,
    custom: <CustomWidget now={now} />,
    year: (
      <Dial
        widget="year"
        value={progress.percent + "%"}
        percent={progress.percent}
        detail={"Day " + progress.elapsed}
      />
    ),
    deadline: <Dial widget="deadline" value="4d" percent={71} detail="Launch" />,
    todos: <HomeTodos companyId={id} now={now} />,
    projects: <HomeProjects companyId={id} now={now} />,
    quota: <SampleQuota now={now} />,
    twin: <SampleTwin now={now} />,
    calendar: (
      <section className="home-panel cal-panel ac-card">
        <header className="home-panel-heading">
          <h2>
            <CalendarDays size={16} /> Calendar
          </h2>
          <small>Today</small>
        </header>
        <div className="ac-content">
          <Row title="Deep work" meta={launch}>
            10:00
          </Row>
          <Row title="Design review" meta={kit}>
            13:30
          </Row>
          <Row title="Launch rehearsal" meta={launch}>
            15:00
          </Row>
        </div>
      </section>
    ),
    note: (
      <section className="home-panel wu-panel">
        <header className="home-panel-heading">
          <h2>
            <StickyNote size={16} /> Quick note
          </h2>
        </header>
        <textarea
          readOnly
          aria-label="Sample note"
          value={"For the Orbit demo\n\nShow offline mode first, then walk through the new shortcuts."}
        />
      </section>
    ),
    focus: (
      <section className="home-panel wu-panel">
        <header className="home-panel-heading">
          <h2>
            <Timer size={16} /> Focus timer
          </h2>
          <small>25 min</small>
        </header>
        <div className="wu-center">
          <span role="timer">18:30</span>
          <progress max={1500} value={390} />
          <span>{launch}</span>
        </div>
      </section>
    ),
  };
  return (
    <QueryClientProvider client={client}>
      <IsRestoringProvider value>{renderHomeGrid(layout, true, nodes, true)}</IsRestoringProvider>
    </QueryClientProvider>
  );
}
