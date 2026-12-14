import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Check, Folder, Github, ImagePlus, LayoutGrid, List, Plus, Trash2, X } from "lucide-react";
import { colors, projectSchema, type Project, type RepoSummary } from "@shared/projects";
import { todosSchema, type Todo } from "@shared/todos";
import { workspaceRequest } from "../../api/workspace";
import { localDate } from "../../lib/atlas-home";
import { useChoices } from "./widget-options";
import "./projects.css";

function blank(name = ""): Project {
  const seed = [...name].reduce((n,c) => n + c.charCodeAt(0), 0);
  return { name, color: colors[seed % colors.length], cover: null, target: null, release: "",
    repository: "", milestones: [], links: [] };
}

function Cover({ p }: { p: Project }) {
  const letters = p.name.trim().split(/\s+/).slice(0,2).map(s => s[0]).join("").toUpperCase();
  return <span aria-hidden className="pr-cover" data-color={p.color}>
    {p.cover ? <img alt="" src={p.cover}/> : <b>{letters || <Folder size={17}/>}</b>}
  </span>;
}

function Progress({ p, tasks, today }: { p: Project; tasks: Todo[]; today: string }) {
  const milestones = p.milestones.length > 0;
  const total = milestones ? p.milestones.length : tasks.length;
  const done = milestones ? p.milestones.filter(m => m.done).length : tasks.filter(t => t.completedAt).length;
  const next = milestones ? p.milestones.find(m => !m.done)?.title : tasks.filter(t => !t.completedAt)
    .sort((a,b) => (a.dueDate ?? "z").localeCompare(b.dueDate ?? "z"))[0]?.title;
  const pct = total ? Math.round(done / total * 100) : 0;
  const due = p.target && new Date(p.target + "T12:00:00").toLocaleDateString(undefined, {month:"short",day:"numeric"});
  return <span className="pr-progress">
    <span className="pr-between"><strong>{p.name}</strong>{total > 0 && <b>{pct}%</b>}</span>
    <span className="pr-between"><small>{p.release || (milestones ? "Release" : "Tasks")}</small>
      {due && <small className={p.target! < today && (!total || done < total) ? "pr-warning" : ""}>{due}</small>}
    </span>
    <span className="pr-bar"><span style={{width:pct+"%"}}/></span>
    <small>{total ? done + " / " + total + (milestones ? " milestones" : " tasks") : "No tasks or milestones"}</small>
    <span className="pr-next"><small>{next ? "Up next" : total ? "Complete" : "Get started"}</small>
      <span>{next ?? (total ? "All done" : "Add a milestone")}</span>
    </span>
  </span>;
}

function RepoCheck({ repo, companyId }: { repo: string; companyId: string }) {
  const query = useQuery({
    queryKey: ["repo-summary",companyId,repo], enabled:false, retry:false,
    queryFn: () => workspaceRequest<RepoSummary>("/atlas/owner/github/" + companyId, "POST", {repository:repo}),
  });
  const result = query.data;
  return <div className="pr-repo">
    <div className="pr-between"><a target="_blank" rel="noreferrer" href={"https://github.com/"+repo}>
      <Github size={16}/> {repo} <ArrowUpRight size={14}/></a>
      <button disabled={query.isFetching} onClick={() => void query.refetch()}>
        {query.isFetching ? "Checking…" : "Check GitHub"}
      </button></div>
    {query.isError ? <small role="alert">{query.error.message}</small> : result ?
      <small role="status">{result.branch}{result.pushed && " · Pushed " + new Date(result.pushed).toLocaleDateString()}
        {" · "}{result.release ? (result.prerelease ? "Pre-release " : "Release ") + result.release : "No releases"}
        {" · Checked " + new Date(query.dataUpdatedAt).toLocaleTimeString()}</small>
      : <small>Check the public repository for its branch, last push and newest release.</small>}
  </div>;
}

async function thumbnail(file: File) {
  if (!["image/jpeg","image/png","image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw Error("Choose a JPEG, PNG or WebP up to 5 MB.");
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 288;
    canvas.height = 120;
    const ctx = canvas.getContext("2d")!;
    const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
    const w = image.width * scale, h = image.height * scale;
    ctx.drawImage(image, (canvas.width-w)/2, (canvas.height-h)/2, w, h);
    for (const quality of [.84,.65,.45,.28]) {
      const uri = canvas.toDataURL("image/jpeg",quality);
      if (uri.length <= 20480) return uri;
    }
    throw Error("Choose a less detailed image.");
  } finally { image.close(); }
}

type Session = { project: Project; previous: string | null; revision: number; edit: boolean };
function Details({ session, companyId, items, today, close }: {
  session: Session; companyId: string; items: Todo[]; today: string; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cache = useQueryClient();
  const key = ["atlas-home","todos",companyId];
  const [saved, setSaved] = useState(session);
  const tasks = items.filter(t => t.project === saved.previous);
  const [p, set] = useState(session.project);
  const [edit, editing] = useState(session.edit);
  const [remove, removing] = useState(false);
  const [error, warn] = useState("");
  const [busy, working] = useState(false);
  const patch = (change: Partial<Project>) => set(prev => ({ ...prev, ...change }));
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  async function save(next: Project | null) {
    if (busy) return;
    if (next && !projectSchema.safeParse(next).success) {
      warn("Check your project name, repository, milestone titles and HTTPS links.");
      return;
    }
    working(true); warn("");
    try {
      const response = await workspaceRequest("/atlas/owner/projects/" + companyId,"POST",{
        expectedRevision:saved.revision, requestId:crypto.randomUUID(), previous:saved.previous,
        ...(next ? {action:"saveProject",project:next} : {action:"removeProject"}),
      });
      const result = todosSchema.parse(response);
      await cache.cancelQueries({queryKey:key});
      cache.setQueryData(key,result);
      if (!next) return close();
      const project = result.projects!.find(row => row.name === next.name.trim())!;
      setSaved({previous:project.name,project,revision:result.revision,edit:false});
      set(project); editing(false); removing(false);
      dialog.current?.scrollTo(0,0);
    } catch (e) {
      warn(e instanceof Error && e.message.includes("another window") ?
        "This workspace changed. Close and reopen the project to load the latest version." :
        e instanceof Error ? e.message : "Could not save this project.");
      await cache.invalidateQueries({queryKey:key});
    } finally { working(false); }
  }
  return <dialog ref={dialog} className="home-detail-dialog pr-dialog" aria-label="Project details"
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <div className="pr-between pr-head">
      <h2>{edit ? saved.previous ? "Edit project" : "New project" : "Project details"}</h2>
      <button disabled={busy} aria-label="Close project" onClick={close}><X size={18}/></button>
    </div>
    {!edit ? <>
      <Cover p={p}/>
      <Progress p={p} tasks={tasks} today={today}/>
      {p.target && <small>Target {p.target}{p.target < today && p.milestones.some(m => !m.done) && " · Overdue"}</small>}
      {p.repository && <RepoCheck key={p.repository} repo={p.repository} companyId={companyId}/>}
      {p.links.length > 0 && <div className="pr-links">{p.links.map((link,i) =>
        <a key={i} href={link.url} target="_blank" rel="noreferrer" title={link.url}>
          {link.label} <ArrowUpRight size={15}/></a>)}</div>}
      <h3>Milestones</h3>
      {p.milestones.length ? p.milestones.map((m,i) =>
        <label className="pr-step" key={i}><input type="checkbox" checked={m.done} disabled={busy}
          onChange={() => void save({...p,milestones:p.milestones.map((step,j) => i === j ? {...step,done:!step.done} : step)})}/>
          {m.title}</label>) : <small>Add milestones to track release progress separately from tasks.</small>}
      <h3>To-dos · {tasks.filter(t => t.completedAt).length} / {tasks.length} done</h3>
      {tasks.length ? tasks.map(t => <div className="pr-step" key={t.id}>
        {t.completedAt ? <Check aria-label="Done" size={16}/> : <span aria-label="Open">○</span>}{t.title}
        {t.dueDate && !t.completedAt && <small className={t.dueDate < today ? "pr-warning" : ""}>{t.dueDate}</small>}
      </div>) : <small>Choose this project when adding a task in To-dos.</small>}
      <div className="pr-actions">
        {remove ? <>
          <span>Remove project and milestones? Its tasks will stay unassigned.</span>
          <button disabled={busy} onClick={() => removing(false)}>Keep</button>
          <button className="pr-warning" disabled={busy} onClick={() => void save(null)}>Remove</button>
        </> : <>
          <button aria-label="Remove project" disabled={busy} onClick={() => removing(true)}><Trash2 size={16}/></button>
          <button className="pr-primary" disabled={busy} onClick={() => editing(true)}>Edit project</button>
        </>}
      </div>
    </> : <form onSubmit={e => {e.preventDefault(); void save(p);}}>
      <fieldset disabled={busy}>
        <label>Project name<input autoFocus required maxLength={48} value={p.name} onChange={e => patch({name:e.target.value})}/></label>
        <Cover p={p}/>
        <div className="pr-tools">
          {colors.map(color => <button key={color} type="button" className="pr-color" data-color={color}
            aria-label={color+" cover"} aria-pressed={p.color === color && !p.cover} onClick={() => patch({color,cover:null})}/>)}
          <label className="pr-upload"><ImagePlus size={16}/> Upload cover
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={async e => {
              const file = e.target.files?.[0];
              if (!file) return;
              e.target.value = ""; working(true); warn("");
              try { patch({cover:await thumbnail(file)}); }
              catch (e) { warn(e instanceof Error ? e.message : "Could not load cover."); }
              finally { working(false); }
            }}/>
          </label>
        </div>
        <div className="pr-fields">
          <label>Release<input maxLength={48} value={p.release} placeholder="e.g. v1.2" onChange={e => patch({release:e.target.value})}/></label>
          <label>Target date<input type="date" min="2000-01-01" max="2199-12-31" value={p.target ?? ""} onChange={e => patch({target:e.target.value || null})}/></label>
        </div>
        <label>GitHub repository<input placeholder="owner/repository" value={p.repository} onChange={e => patch({repository:e.target.value})} onBlur={e =>
          patch({repository:e.target.value.replace(/^https:\/\/github\.com\//i,"").replace(/\/$/,"").replace(/\.git$/,"")})}/></label>
        <h3>Milestones</h3>
        {p.milestones.map((m,i) => <div className="pr-line" key={i}>
          <input type="checkbox" checked={m.done} aria-label={"Complete milestone "+(i+1)}
            onChange={e => patch({milestones:p.milestones.map((v,j) => j === i ? {...v,done:e.target.checked} : v)})}/>
          <input aria-label={"Milestone "+(i+1)} required maxLength={96} value={m.title}
            onChange={e => patch({milestones:p.milestones.map((v,j) => j === i ? {...v,title:e.target.value} : v)})}/>
          <button type="button" aria-label={"Remove milestone "+(i+1)} onClick={() => patch({milestones:p.milestones.filter((_,j) => j !== i)})}><X size={15}/></button>
        </div>)}
        <button type="button" disabled={p.milestones.length >= 32} onClick={() => patch({milestones:[...p.milestones,{title:"",done:false}]})}><Plus size={15}/> Add milestone</button>
        <h3>Shortcuts</h3>
        {p.links.map((link,i) => <div className="pr-line" key={i}>
          <div className="pr-fields">
            <input aria-label={"Shortcut label "+(i+1)} placeholder="Label" required maxLength={32} value={link.label}
              onChange={e => patch({links:p.links.map((v,j) => j === i ? {...v,label:e.target.value} : v)})}/>
            <input aria-label={"Shortcut URL "+(i+1)} placeholder="https://" required type="url" maxLength={512} value={link.url}
              onChange={e => patch({links:p.links.map((v,j) => j === i ? {...v,url:e.target.value} : v)})}/>
          </div>
          <button type="button" aria-label={"Remove shortcut "+(i+1)} onClick={() => patch({links:p.links.filter((_,j) => j !== i)})}><X size={15}/></button>
        </div>)}
        <button type="button" disabled={p.links.length >= 6} onClick={() => patch({links:[...p.links,{label:"",url:""}]})}><Plus size={15}/> Add shortcut</button>
        <div className="pr-actions">
          <button type="button" onClick={() => { if (!saved.previous) return close(); set(saved.project); editing(false); warn(""); }}>Cancel</button>
          <button className="pr-primary" type="submit">Save project</button>
        </div>
      </fieldset>
    </form>}
    {error && <p className="pr-warning" role="alert">{error}</p>}
  </dialog>;
}

export function HomeProjects({companyId, now}: {companyId: string; now: number}) {
  const [layout] = useChoices("projects");
  const [override, setOverride] = useState<{from: string; list: boolean}>();
  const list = override?.from === layout ? override.list : layout === "list";
  const [session, open] = useState<Session | null>(null);
  const query = useQuery({
    queryKey: ["atlas-home","todos",companyId],
    queryFn: async () => todosSchema.parse(await workspaceRequest("/atlas/owner/todos/" + encodeURIComponent(companyId))),
    refetchInterval: 30_000, retry: false,
  });
  const state = query.data;
  const today = localDate(now, Intl.DateTimeFormat().resolvedOptions().timeZone);
  const groups = new Map<string,Todo[]>();
  const cards = new Map((state?.projects ?? []).map(p => [p.name,p]));
  for (const t of state?.items ?? []) {
    if (!t.project) continue;
    if (!cards.has(t.project)) cards.set(t.project, blank(t.project));
    if (!groups.has(t.project)) groups.set(t.project, []);
    groups.get(t.project)!.push(t);
  }
  function show(p?: Project) {
    if (state) open({project:p ?? blank(),previous:p?.name ?? null,revision:state.revision,edit:!p});
  }
  return <section className="home-panel pr-panel" aria-label="Projects">
    <header className="home-panel-heading">
      <h2><Folder size={17}/> Projects</h2>
      <div className="pr-tools">
        <button aria-label={list ? "Show project cards" : "Show project list"}
          onClick={() => setOverride({from:layout,list:!list})}>{list ? <LayoutGrid size={15}/> : <List size={17}/>}</button>
        <button className="pr-primary" aria-label="New project" disabled={!state} onClick={() => show()}><Plus size={16}/> New</button>
      </div>
    </header>
    {query.isError && <p role="alert">Couldn’t load projects. <button onClick={() => void query.refetch()}>Retry</button></p>}
    {query.isPending && <p>Loading projects…</p>}
    {state && (cards.size ? <div className="pr-cards" data-list={list}>
      {[...cards.values()].map(p => <article key={p.name}>
        <button className="pr-card" aria-label={"Open "+p.name} onClick={() => show(p)}>
          <Cover p={p}/><Progress p={p} tasks={groups.get(p.name) ?? []} today={today}/>
        </button>
        {!p.repository && p.links.length > 0 && <a className="pr-git" href={p.links[0].url} target="_blank" rel="noreferrer"
          title={p.links[0].label} aria-label={p.links[0].label+" for "+p.name}><ArrowUpRight size={16}/></a>}
        {p.repository && <a className="pr-git" href={"https://github.com/"+p.repository} target="_blank" rel="noreferrer"
          title={p.repository} aria-label={"GitHub for "+p.name}><Github size={15}/></a>}
      </article>)}
    </div> : <div className="pr-empty">
      <Folder size={24}/><strong>Track your next release</strong>
      <span>Create a project or give a to-do a project name.</span>
      <button onClick={() => show()}><Plus size={15}/> Create project</button>
    </div>)}
    {session && <Details session={session} companyId={companyId} items={state?.items ?? []} today={today} close={() => open(null)}/>}
  </section>;
}
