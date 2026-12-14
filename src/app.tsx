import "./base.css";
import { useEffect, useState } from "react";
import { HomeProjects } from "./components/home/HomeProjects";
import { HomeTodos } from "./components/home/HomeTodos";
import { CustomWidget } from "./components/home/CustomWidget";
import { AiQuota } from "./components/home/AiQuota";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { CalendarDays, Circle } from "lucide-react";
import { useHomeLayout, renderHomeGrid } from "./components/home/HomeLayout";
import { useChoices } from "./components/home/widget-options";
import { HomeDeadlines } from "./components/home/HomeDeadlines";
import { yearProgress } from "./lib/atlas-home";
import { useAtlasLaunchReady } from "./lib/atlas-launch";
import { AtlasSetupPage } from "./pages/AtlasSetupPage";

type Workspace = {id: string; name: string; quotaSources: {codex: boolean; claude: boolean}};
type Reading = {value: string; detail: string; percent?: number};

function Dial({widget, value, detail, percent}: Reading & {widget: "year" | "deadline"}) {
  const title = widget === "year" ? "Year progress" : "Deadline";
  const caption = value === "Choose" ? "Select date" : detail.split(" · ")[0].replace(/^\d+ days? /, "");
  const compact = useChoices(widget)[0] === "value";
  return <section className="home-panel home-gauge" aria-label={title} title={detail}>
    <h2><CalendarDays size={16}/>{title}</h2>
    <div className="home-gauge-dial">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="60" cy="60" r="51" className="home-gauge-track"/>
        {percent !== undefined && <circle cx="60" cy="60" r="51" className="home-gauge-progress" pathLength="100"
          strokeDasharray={percent + " 100"} transform={widget === "year" ? "translate(120 0) scale(-1 1) rotate(-90 60 60)" : "rotate(-90 60 60)"}/>}
      </svg>
      <div className="home-gauge-reading" data-long={value.length > 4}>
        <strong>{value}</strong><span className={compact ? "sr-only" : undefined} aria-label={detail}>{caption}</span>
      </div>
    </div>
  </section>;
}

function Home({workspace}: {workspace: Workspace}) {
  const layout = useHomeLayout(workspace.id);
  const [now, setNow] = useState(Date.now);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(interval);
  }, []);
  const ready = layout.ready && (loaded || layout.layout.hidden.includes("deadline"));
  useAtlasLaunchReady(ready);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const progress = yearProgress(now, timeZone);
  return <div className="atlas-home-shell atlas-local-shell">
    <header className="home-switcher atlas-local-header">
      <div className="atlas-local-brand">
        <img src="/atlas/brand/atlas-wordmark.svg" alt="Atlas" width="124" height="26"/>
        <span title={workspace.name}>{workspace.name}</span>
      </div>
      <div id="home-toolbar-slot"><div className="home-toolbar">
        <time className="home-toolbar-date">{new Date(now).toLocaleDateString([], {weekday:"short", month:"short",day:"numeric"})}
          <span>{new Date(now).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}</span>
        </time>
        {layout.button}
      </div></div>
    </header>
    <main id="main-content"><div className="atlas-home">
      <h1 className="sr-only">Home</h1>
      {layout.editor}
      {renderHomeGrid(layout.layout, ready, {
        ...layout.extras,
        projects: <HomeProjects companyId={workspace.id} now={now}/>,
        todos: <HomeTodos companyId={workspace.id} now={now}/>,
        custom: <CustomWidget now={now}/>,
        quota: <AiQuota sources={workspace.quotaSources} companyId={workspace.id} now={now} />,
        year: <Dial widget="year" value={progress.percent + "%"} detail={"Day " + progress.elapsed} percent={progress.percent}/>,
        deadline: <HomeDeadlines companyId={workspace.id} now={now} onReady={setLoaded} renderGauge={props => <Dial widget="deadline" {...props}/>}/>,
      }, layout.live)}
      <footer className="home-footer"><span><Circle size={9}/> ATLAS　/ HOME</span><span>Local workspace</span></footer>
    </div></main>
  </div>;
}

function App() {
  const result = useQuery({queryKey:["workspace"], retry:false, staleTime:Infinity, queryFn:async ():Promise<Workspace[]> => {
    const res = await fetch("/api/companies", {signal:AbortSignal.timeout(10000)});
    if (!res.ok) throw Error("Workspace unavailable");
    return res.json();
  }});
  if (result.isPending) return null;
  const workspace = result.data?.[0];
  return workspace ? <Home workspace={workspace}/> : <AtlasSetupPage loadFailed={result.isError}/>;
}

const client = new QueryClient();
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}><App/></QueryClientProvider>);
