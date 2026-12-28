import { milestoneStatus } from "@shared/milestones";
import { calendarClock } from "../../lib/zoned";
import { HomePageLink } from "./HomePageLink";
import { useStudio, useTodoData } from "../../studio/state";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useProjectPages } from "../../studio/ProjectPages";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Check,
  Folder,
  Github,
  ImagePlus,
  LayoutGrid,
  List,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import {
  colors,
  clearProjectPin,
  defaultProjectColor,
  pinnedProject,
  projectRemovalNotice,
  projectSchema,
  priorities,
  type Project,
  type RepoSummary,
} from "@shared/projects";
import { ProjectLinks } from "../../studio/ProjectLinks";
import { ProjectLinkReview, sharedProjectLinks, type SharedLinks } from "../../studio/ProjectLinkReview";
import { todosSchema, type Todo } from "@shared/todos";
import { workspaceRequest } from "../../api/workspace";

import { useChoices } from "./widget-options";
import "./projects.css";

import { useSources, active } from "../../studio/connections";
import { gitlabRepository, pinGitlab } from "@shared/gitlab";
import {
  components,
  connectedMilestones,
  matchesMilestone,
  milestoneKey,
  defaultComponents,
  progress,
  finishedProject,
  strategies,
  projectStages,
  trackingSchema,
  type Tracking,
  type Report,
} from "@shared/tracking";

export function blank(name = ""): Project {
  return {
    name,
    color: defaultProjectColor(name),
    cover: null,
    target: null,
    release: "",
    repository: "",
    milestones: [],
    links: [],
  };
}

export function Cover({ p }: { p: Project }) {
  const letters = p.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join("")
    .toUpperCase();
  return (
    <span aria-hidden className="pr-cover" data-color={p.color}>
      {p.cover ? <img alt="" src={p.cover} /> : <b>{letters || <Folder size={17} />}</b>}
    </span>
  );
}

function Progress({
  p,
  tasks,
  today,
  reports,
}: {
  p: Project;
  tasks: Todo[];
  today: string;
  reports?: Report[];
}) {
  const { value, basis } = progress(p, tasks, reports);
  const next =
    p.milestones.find((m) => !m.done)?.title ??
    tasks.filter((t) => !t.completedAt).sort((a, b) => (a.dueDate ?? "z").localeCompare(b.dueDate ?? "z"))[0]
      ?.title;
  const due =
    p.target &&
    new Date(p.target + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return (
    <span className="pr-progress">
      <span className="pr-between">
        <strong>{p.name}</strong>
        {value !== null && <b>{value}%</b>}
      </span>
      <span className="pr-between">
        <small>{p.release || (p.milestones.length ? "Release" : "Tasks")}</small>
        {due && (
          <small className={p.target! < today && !finishedProject(p, value) ? "pr-warning" : ""}>{due}</small>
        )}
      </span>
      <span className="pr-bar">
        <span style={{ width: (value ?? 0) + "%" }} />
      </span>
      <small>{basis}</small>
      <span className="pr-next">
        <small>{next ? "Up next" : value === 100 ? "Complete" : "Tracking"}</small>
        <span>{next ?? (value === 100 ? "All done" : strategies[p.tracking?.method ?? "auto"])}</span>
      </span>
    </span>
  );
}

export function RepoCheck({ repo, companyId }: { repo: string; companyId: string }) {
  const query = useQuery({
    queryKey: ["repo-summary", companyId, repo],
    enabled: false,
    retry: false,
    queryFn: () =>
      workspaceRequest<RepoSummary>("/atlas/owner/github/" + companyId, "POST", { repository: repo }),
  });
  const result = query.data;
  return (
    <div className="pr-repo">
      <div className="pr-between">
        <a target="_blank" rel="noreferrer" href={"https://github.com/" + repo}>
          <Github size={16} /> {repo} <ArrowUpRight size={14} />
        </a>
        <button disabled={query.isFetching} onClick={() => void query.refetch()}>
          {query.isFetching ? "Checking…" : "Check GitHub"}
        </button>
      </div>
      {query.isError ? (
        <small role="alert">{query.error.message}</small>
      ) : result ? (
        <small role="status">
          {result.branch}
          {result.pushed &&
            " · Pushed " +
              new Date(result.pushed).toLocaleDateString(undefined, { timeZone: calendarClock.zone })}
          {" · "}
          {result.release
            ? (result.prerelease ? "Pre-release " : "Release ") + result.release
            : "No releases"}
          {" · Checked " + calendarClock.time.format(query.dataUpdatedAt)}
        </small>
      ) : (
        <small>Check the public repository for its branch, last push and newest release.</small>
      )}
    </div>
  );
}

async function thumbnail(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw Error("Choose a JPEG, PNG or WebP up to 5 MB.");
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 288;
    canvas.height = 120;
    const ctx = canvas.getContext("2d")!;
    const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
    const w = image.width * scale,
      h = image.height * scale;
    ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    for (const quality of [0.84, 0.65, 0.45, 0.28]) {
      const uri = canvas.toDataURL("image/jpeg", quality);
      if (uri.length <= 20480) return uri;
    }
    throw Error("Choose a less detailed image.");
  } finally {
    image.close();
  }
}

export type Session = { project: Project; previous: string | null; revision: number; edit: boolean };
export function Details({
  session,
  companyId,
  items,
  today,
  close,
  reports,
  projects = [],
  onSaved,
}: {
  projects?: Project[];
  reports?: Report[];
  onSaved?: (project: Project | null) => void;
  session: Session;
  companyId: string;
  items: Todo[];
  today: string;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cache = useQueryClient();
  const key = ["atlas-home", "todos", companyId];
  const { prefs, configure } = useStudio();
  const [saved, setSaved] = useState(session);
  const tasks = items.filter((t) => t.project === saved.previous);
  const taskMap = new Map(tasks.map(t => [t.id, t]));
  const [p, set] = useState<Project>(() =>
    session.previous === null && prefs.method !== "auto"
      ? { ...session.project, tracking: trackingSchema.parse({ method: prefs.method }) }
      : session.project,
  );
  const [edit, editing] = useState(session.edit);
  const [remove, removing] = useState(false);
  const [pendingLinks, setPendingLinks] = useState(false);
  const [sharing, reviewLinks] = useState<SharedLinks>();
  const [error, warn] = useState("");
  const [busy, working] = useState(false);
  const patch = (change: Partial<Project>) => set((prev) => ({ ...prev, ...change }));
  const removedLinks = saved.project.milestones.filter(m => m.work).length - p.milestones.filter(m => m.work).length;
  const track = p.tracking ?? trackingSchema.parse({});
  const others = projects.filter((pr) => pr.name !== saved.previous);
  const dependencyNames = track.depends ?? [];
  const selected = track.hybrid ?? defaultComponents;
  const usesGit = track.method === "github" || (track.method === "hybrid" && selected.includes("github"));
  const sources = useSources(usesGit);
  const chosen = track.github;
  const liveMilestones = connectedMilestones(active(sources.data));
  const snapshot = chosen && !liveMilestones.has(milestoneKey(chosen));
  const options = [...connectedMilestones(active(sources.data), chosen).values()];
  // Match saveProject's evidence selection. A draft rename still owns the
  // previous name's reports. New drafts never inherit a namesake's records.
  const savedChoice = saved.project.tracking?.github;
  const prior = savedChoice && saved.previous ? savedChoice : undefined;
  const choice = usesGit && chosen && matchesMilestone(p, chosen) && sources.data
    ? connectedMilestones(active(sources.data), prior).get(milestoneKey(chosen))
    : undefined;
  const github: Tracking["github"] = choice?.gitlab && snapshot
    ? { ...choice, gitlab: { ...choice.gitlab, paused: true } }
    : choice;
  const draft = edit && (!usesGit || github)
    ? progress(
        { ...p, name: saved.previous ?? p.name, tracking: { ...track, github } },
        saved.previous ? tasks : [],
        saved.previous ? reports : [],
      )
    : undefined;
  function tracking(change: Partial<Tracking>) {
    patch({ tracking: { ...track, ...change } });
  }
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  // When the dialog is still closed, focusing a descendant can clear
  // WebKit's record of the trigger that should receive focus on Escape.
  useLayoutEffect(() => {
    if (edit) dialog.current?.querySelector<HTMLInputElement>("[data-project-name]")?.focus();
  }, [edit]);
  async function save(next: Project | null, confirmed = false) {
    if (busy) return;
    if (edit && pendingLinks) {
      warn("Link or clear the pending repository or directory before saving.");
      return;
    }
    if (next && usesGit && (!chosen || !matchesMilestone(next, chosen))) {
      warn("Choose a milestone from a linked repository.");
      return;
    }
    if (next?.tracking?.start && next.target && next.tracking.start > next.target) {
      warn("Choose a start date before the target.");
      return;
    }
    if (next && !projectSchema.safeParse(next).success) {
      warn("Check your project name, repository, milestone titles and HTTPS links.");
      return;
    }
    if (next && !confirmed) {
      const review = sharedProjectLinks(next, saved.previous ? saved.project : undefined, projects);
      if (review) return reviewLinks(review);
    }
    working(true);
    warn("");
    try {
      const response = await workspaceRequest("/atlas/owner/projects/" + companyId, "POST", {
        expectedRevision: saved.revision,
        requestId: crypto.randomUUID(),
        previous: saved.previous,
        ...(next ? { action: "saveProject", project: next } : { action: "removeProject" }),
        ...(next && removedLinks > 0 ? { removedLinks } : {}),
      });
      const result = todosSchema.parse(response);
      await cache.cancelQueries({ queryKey: key });
      cache.setQueryData(key, result);
      if (saved.previous && saved.previous !== next?.name.trim()) {
        if (pinnedProject(prefs, saved.project)) {
          const current = result.projects?.find((row) => row.name === next?.name.trim());
          configure(current ? { pinProject: current.name, pinProjectId: current.id } : clearProjectPin);
        }
        await cache.invalidateQueries({ queryKey: ["atlas-home", "planner", companyId] });
      }
      if (!next) {
        onSaved?.(null);
        return close();
      }
      const project = result.projects!.find((row) => row.name === next.name.trim())!;
      if (onSaved && edit) {
        onSaved(project);
        return close();
      }
      setSaved({ previous: project.name, project, revision: result.revision, edit: false });
      set(project);
      editing(false);
      removing(false);
      dialog.current?.scrollTo(0, 0);
    } catch (e) {
      warn(
        e instanceof Error && e.message.includes("another window")
          ? "This workspace changed. Close and reopen the project to load the latest version."
          : e instanceof Error
            ? e.message
            : "Could not save this project.",
      );
      await cache.invalidateQueries({ queryKey: key });
    } finally {
      working(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="home-detail-dialog pr-dialog"
      aria-label="Project details"
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="pr-between pr-head">
        <h2>{edit ? (saved.previous ? "Edit project" : "New project") : "Project details"}</h2>
        <button disabled={busy} aria-label="Close project" onClick={close}>
          <X size={18} />
        </button>
      </div>
      {!edit ? (
        <>
          <Cover p={p} />
          <Progress p={p} tasks={tasks} today={today} reports={reports} />
          {p.target && (
            <small>
              Target {p.target}
              {p.target < today && !finishedProject(p, progress(p, tasks, reports).value) && " · Overdue"}
            </small>
          )}
          {p.repository && <RepoCheck key={p.repository} repo={p.repository} companyId={companyId} />}
          {p.links.length > 0 && (
            <div className="pr-links">
              {p.links.map((link, i) => (
                <a key={i} href={link.url} target="_blank" rel="noreferrer" title={link.url}>
                  {link.label} <ArrowUpRight size={15} />
                </a>
              ))}
            </div>
          )}
          <a href={"#projects/" + encodeURIComponent(p.name)} onClick={close}>
            Open project tracker <ArrowUpRight size={14} />
          </a>
          <h3>Milestones</h3>
          {p.milestones.length ? (
            p.milestones.map((m, i) => (
              <label className="pr-step" key={i}>
                <input
                  type="checkbox"
                  checked={m.done}
                  disabled={busy || !!m.work}
                  onChange={() =>
                    void save({
                      ...p,
                      milestones: p.milestones.map((step, j) =>
                        i === j ? { ...step, done: !step.done } : step,
                      ),
                    })
                  }
                />
                {m.title}
                {m.work && <small>{milestoneStatus(m, taskMap).completed}/{m.work.ids.length} tasks · {milestoneStatus(m, taskMap).state}</small>}
              </label>
            ))
          ) : (
            <small>Add milestones, then link tasks in the project tracker.</small>
          )}
          <h3>
            To-dos · {tasks.filter((t) => t.completedAt).length} / {tasks.length} done
          </h3>
          {tasks.length ? (
            tasks.map((t) => (
              <div className="pr-step" key={t.id}>
                {t.completedAt ? <Check aria-label="Done" size={16} /> : <span aria-label="Open">○</span>}
                {t.title}
                {t.dueDate && !t.completedAt && (
                  <small className={t.dueDate < today ? "pr-warning" : ""}>{t.dueDate}</small>
                )}
              </div>
            ))
          ) : (
            <small>Choose this project when adding a task in To-dos.</small>
          )}
          <div className="pr-actions">
            {remove ? (
              <>
                <span>{projectRemovalNotice}</span>
                <button disabled={busy} onClick={() => removing(false)}>
                  Keep
                </button>
                <button className="pr-warning" disabled={busy} onClick={() => void save(null)}>
                  Remove
                </button>
              </>
            ) : (
              <>
                <button aria-label="Remove project" disabled={busy} onClick={() => removing(true)}>
                  <Trash2 size={16} />
                </button>
                <button className="pr-primary" disabled={busy} onClick={() => editing(true)}>
                  Edit project
                </button>
              </>
            )}
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(p);
          }}
        >
          <fieldset disabled={busy}>
            <label>
              Project name
              <input
                data-project-name
                required
                maxLength={48}
                value={p.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </label>
            <Cover p={p} />
            <div className="pr-tools">
              {colors.map((color) => (
                <button
                  key={color}
                  type="button"
                  className="pr-color"
                  data-color={color}
                  aria-label={color + " cover"}
                  aria-pressed={p.color === color && !p.cover}
                  onClick={() => patch({ color, cover: null })}
                />
              ))}
              <label className="pr-upload">
                <ImagePlus size={16} /> Upload cover
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    e.target.value = "";
                    working(true);
                    warn("");
                    try {
                      patch({ cover: await thumbnail(file) });
                    } catch (e) {
                      warn(e instanceof Error ? e.message : "Could not load cover.");
                    } finally {
                      working(false);
                    }
                  }}
                />
              </label>
            </div>
            <div className="pr-fields">
              <label>
                Project category
                <input
                  maxLength={48}
                  value={p.category ?? ""}
                  placeholder="Optional"
                  onChange={(e) => patch({ category: e.target.value })}
                />
              </label>
              <label>
                Project priority
                <select
                  value={p.priority ?? "normal"}
                  onChange={(e) => patch({ priority: e.target.value as Project["priority"] })}
                >
                  {priorities.map((value) => (
                    <option key={value} value={value}>
                      {value[0].toUpperCase() + value.slice(1)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="pr-fields">
              <label>
                Release
                <input
                  maxLength={48}
                  value={p.release}
                  placeholder="e.g. v1.2"
                  onChange={(e) => patch({ release: e.target.value })}
                />
              </label>
              <label>
                Target date
                <input
                  type="date"
                  min="2000-01-01"
                  max="2199-12-31"
                  value={p.target ?? ""}
                  onChange={(e) => patch({ target: e.target.value || null })}
                />
              </label>
            </div>
            <div className="pr-fields">
              <label>
                Project stage
                <select
                  value={track.status}
                  onChange={(e) => tracking({ status: e.target.value as Tracking["status"] })}
                >
                  {Object.entries(projectStages).map(([v, n]) => (
                    <option key={v} value={v}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Start date
                <input
                  type="date"
                  min="2000-01-01"
                  max={p.target || "2199-12-31"}
                  value={track.start ?? ""}
                  onChange={(e) => tracking({ start: e.target.value || null })}
                />
              </label>
            </div>
            <div className="pr-fields">
              <label>
                Planned hours
                <input
                  type="number"
                  placeholder="Optional"
                  min="0"
                  max="1000000"
                  step="0.25"
                  value={track.hours ?? ""}
                  onChange={(e) => tracking({ hours: e.target.value ? +e.target.value : undefined })}
                />
              </label>
              <label>
                Hourly rate in USD
                <input
                  type="number"
                  placeholder="Optional"
                  min="0"
                  max="1000000"
                  step="0.01"
                  value={p.hourlyRate ?? ""}
                  onChange={(e) => patch({ hourlyRate: e.target.value ? +e.target.value : undefined })}
                />
              </label>
              <label>
                AI budget in USD
                <input
                  type="number"
                  placeholder="Optional"
                  min="0"
                  max="10000000"
                  step="0.01"
                  value={track.budget ?? ""}
                  onChange={(e) => tracking({ budget: e.target.value ? +e.target.value : undefined })}
                />
              </label>
            </div>
            <label>
              Objective
              <textarea
                maxLength={2500}
                rows={2}
                value={track.description}
                onChange={(e) => tracking({ description: e.target.value })}
              />
            </label>
            <label>
              Blockers
              <textarea
                maxLength={2000}
                rows={2}
                value={track.blockers}
                onChange={(e) => tracking({ blockers: e.target.value })}
              />
            </label>
            {others.length > 0 && (
              <details className="pr-dependencies">
                <summary>Project dependencies · {dependencyNames.length}</summary>
                <small>
                  Choose projects that should finish first. This flags dependencies without changing progress.
                </small>
                <div className="pr-components">
                  {others.map((row) => (
                    <label key={row.name}>
                      <input
                        type="checkbox"
                        checked={dependencyNames.includes(row.name)}
                        disabled={dependencyNames.length >= 24 && !dependencyNames.includes(row.name)}
                        onChange={(e) =>
                          tracking({
                            depends: e.target.checked
                              ? [...dependencyNames, row.name]
                              : dependencyNames.filter((name) => name !== row.name),
                          })
                        }
                      />
                      {row.name}
                    </label>
                  ))}
                </div>
              </details>
            )}
            <label>
              Progress method
              <select
                value={track.method}
                onChange={(e) => tracking({ method: e.target.value as Tracking["method"] })}
              >
                {Object.entries(strategies).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            {(track.method === "manual" || (track.method === "hybrid" && selected.includes("manual"))) && (
              <label>
                Completion percentage
                <input
                  required
                  type="number"
                  min="0"
                  max="100"
                  value={track.manual}
                  onChange={(e) => tracking({ manual: +e.target.value })}
                />
              </label>
            )}
            {track.method === "auto" && (
              <small>Uses milestones when present, otherwise task completion.</small>
            )}
            {track.method === "agent" && !draft?.usesReport && (
              <small>Review a report in Projects before a percentage appears.</small>
            )}
            {track.method === "hybrid" && (
              <>
                <small>Available components count equally. Missing values are excluded.</small>
                <div className="pr-components">
                  {components.map((c) => (
                    <label key={c}>
                      <input
                        type="checkbox"
                        checked={selected.includes(c)}
                        disabled={selected.length === 1 && selected[0] === c}
                        onChange={(e) =>
                          tracking({
                            hybrid: e.target.checked ? [...selected, c] : selected.filter((x) => x !== c),
                          })
                        }
                      />
                      {strategies[c]}
                    </label>
                  ))}
                </div>
              </>
            )}
            {usesGit && (
              <>
                <label>
                  Connected milestone
                  <select
                    required
                    value={chosen ? milestoneKey(chosen) : ""}
                    onChange={(e) => {
                      const github = options.find((m) => milestoneKey(m) === e.target.value);
                      if (github?.gitlab) {
                        const repository = gitlabRepository(github.repository);
                        const links = pinGitlab(p, repository, github.gitlab.project);
                        if (!repository || links.repositories.length > 16)
                          return warn("Remove another repository link before adding this GitLab project.");
                        patch({ ...links, tracking: { ...track, github } });
                      } else if (github)
                        patch({ repository: github.repository, tracking: { ...track, github } });
                      else tracking({ github: undefined });
                    }}
                  >
                    <option value="">Select milestone…</option>
                    {options.map((m) => (
                      <option key={milestoneKey(m)} value={milestoneKey(m)}>
                        {m.gitlab ? "GitLab · " + (m.gitlab.group ? "Group · " : "") : "GitHub · "}
                        {m.repository}#{m.number} · {m.title} ({m.closed}/{m.open + m.closed})
                        {m.gitlab?.group && " · " + m.identity?.slice(0, 8)}
                        {!liveMilestones.has(milestoneKey(m)) && " · Saved snapshot"}
                      </option>
                    ))}
                  </select>
                </label>
                <small>
                  {snapshot
                    ? chosen?.gitlab
                      ? "This saved snapshot is paused. Refresh the connection and select the current milestone to resume tracking."
                      : "Atlas keeps the last saved count. Refresh the connection to check for updates."
                    : chosen?.gitlab
                      ? "Saving links this GitLab project. Progress counts its visible issues only, even for group milestones. Missing or incomplete counts pause tracking."
                      : options.length
                        ? "Atlas saves the latest count of closed and open items with your project. Disconnecting retains the last snapshot."
                        : "Connect GitHub or enable milestone counts for GitLab in Integrations, then refresh."}
                </small>
              </>
            )}
            <small role="status">
              <strong>Preview · {draft?.value == null ? "Unavailable" : draft.value + "%"}</strong>
              {draft && " · " + draft.basis}
              {draft?.method === "hybrid" && draft.missing.length > 0 && " · Excluded · " + draft.missing.join(", ")}
            </small>
            {prior && !usesGit && (
              <small className="pr-warning">
                Saving this method removes the selected repository milestone. Choose it again from a
                connection to resume tracking. Recorded percentages stay in history.
              </small>
            )}
            <label>
              GitHub repository
              <input
                placeholder="owner/repository"
                value={p.repository}
                onChange={(e) => patch({ repository: e.target.value })}
                onBlur={(e) =>
                  patch({
                    repository: e.target.value
                      .replace(/^https:\/\/github\.com\//i, "")
                      .replace(/\/$/, "")
                      .replace(/\.git$/, ""),
                  })
                }
              />
            </label>
            <ProjectLinks project={p} others={others} patch={patch} dirty={setPendingLinks} />
            <h3>Milestones</h3>
            {removedLinks > 0 && <small role="status">Saving removes the selected milestones and their links. Tasks stay in the project.</small>}
            {p.milestones.map((m, i) => (
              <div key={i}>
                <div className="pr-line">
                  <input
                    type="checkbox"
                    checked={m.done}
                    disabled={!!m.work}
                    aria-label={"Complete milestone " + (i + 1)}
                    onChange={(e) =>
                      patch({
                        milestones: p.milestones.map((v, j) =>
                          j === i ? { ...v, done: e.target.checked } : v,
                        ),
                      })
                    }
                  />
                  <input
                    aria-label={"Milestone " + (i + 1)}
                    required
                    maxLength={96}
                    value={m.title}
                    onChange={(e) =>
                      patch({
                        milestones: p.milestones.map((v, j) =>
                          j === i ? { ...v, title: e.target.value } : v,
                        ),
                      })
                    }
                  />
                  <button
                    type="button"
                    aria-label={"Remove milestone " + (i + 1)}
                    onClick={() => patch({ milestones: p.milestones.filter((_, j) => j !== i) })}
                  >
                    <X size={15} />
                  </button>
                </div>
                {m.work && <small>Manage linked tasks and sign-off in the project tracker.</small>}
                <div className="pr-fields pr-milestone">
                  <label>
                    Milestone date {i + 1}
                    <input
                      type="date"
                      min="2000-01-01"
                      max="2199-12-31"
                      value={m.date ?? ""}
                      onChange={(e) =>
                        patch({
                          milestones: p.milestones.map((s, j) =>
                            i === j ? { ...s, date: e.target.value || null } : s,
                          ),
                        })
                      }
                    />
                  </label>
                  <label>
                    Weight {i + 1}
                    <input
                      type="number"
                      required
                      min={1}
                      max={1000}
                      value={m.weight ?? 1}
                      onChange={(e) =>
                        patch({
                          milestones: p.milestones.map((s, j) =>
                            i === j ? { ...s, weight: +e.target.value } : s,
                          ),
                        })
                      }
                    />
                  </label>
                </div>
              </div>
            ))}
            <button
              type="button"
              disabled={p.milestones.length >= 32}
              onClick={() => patch({ milestones: [...p.milestones, { title: "", done: false }] })}
            >
              <Plus size={15} /> Add milestone
            </button>
            <h3>Shortcuts</h3>
            {p.links.map((link, i) => (
              <div className="pr-line" key={i}>
                <div className="pr-fields">
                  <input
                    aria-label={"Shortcut label " + (i + 1)}
                    placeholder="Label"
                    required
                    maxLength={32}
                    value={link.label}
                    onChange={(e) =>
                      patch({ links: p.links.map((v, j) => (j === i ? { ...v, label: e.target.value } : v)) })
                    }
                  />
                  <input
                    aria-label={"Shortcut URL " + (i + 1)}
                    placeholder="https://"
                    required
                    type="url"
                    maxLength={512}
                    value={link.url}
                    onChange={(e) =>
                      patch({ links: p.links.map((v, j) => (j === i ? { ...v, url: e.target.value } : v)) })
                    }
                  />
                </div>
                <button
                  type="button"
                  aria-label={"Remove shortcut " + (i + 1)}
                  onClick={() => patch({ links: p.links.filter((_, j) => j !== i) })}
                >
                  <X size={15} />
                </button>
              </div>
            ))}
            <button
              type="button"
              disabled={p.links.length >= 6}
              onClick={() => patch({ links: [...p.links, { label: "", url: "" }] })}
            >
              <Plus size={15} /> Add shortcut
            </button>
            <div className="pr-actions">
              <button
                type="button"
                onClick={() => {
                  if (!saved.previous) return close();
                  set(saved.project);
                  setPendingLinks(false);
                  editing(false);
                  warn("");
                }}
              >
                Cancel
              </button>
              <button className="pr-primary" type="submit">
                Save project
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {error && (
        <p className="pr-warning" role="alert">
          {error}
        </p>
      )}
      {sharing && (
        <ProjectLinkReview
          review={sharing}
          close={() => reviewLinks(undefined)}
          confirm={() => {
            reviewLinks(undefined);
            void save(sharing.project, true);
          }}
        />
      )}
    </dialog>
  );
}

export function HomeProjects({ companyId, now }: { companyId: string; now: number }) {
  const choices = useChoices("projects");
  const [layout] = choices;
  const sort = choices.includes("sort:az") ? 1 : choices.includes("sort:za") ? -1 : 0;
  const [override, setOverride] = useState<{ from: string; list: boolean }>();
  const list = override?.from === layout ? override.list : layout === "list";
  const [session, open] = useState<Session | null>(null);
  const query = useTodoData();
  const state = query.data;
  const today = calendarClock.day(now);
  const { groups, cards } = useMemo(() => {
    const groups = new Map<string, Todo[]>();
    const all = new Map((state?.projects ?? []).map((p) => [p.name, p]));
    for (const t of state?.items ?? []) {
      if (!t.project) continue;
      if (!all.has(t.project)) all.set(t.project, blank(t.project));
      if (!groups.has(t.project)) groups.set(t.project, []);
      groups.get(t.project)!.push(t);
    }
    const cards = [...all.values()].filter((p) => !p.archived);
    if (sort) {
      const collator = new Intl.Collator(undefined, { numeric: true });
      cards.sort((a, b) => sort * collator.compare(a.name, b.name));
    }
    return { groups, cards };
  }, [state, sort]);
  const page = useProjectPages(cards, String(sort), true);
  function show(p?: Project) {
    if (state) open({ project: p ?? blank(), previous: p?.name ?? null, revision: state.revision, edit: !p });
  }
  return (
    <section className="home-panel pr-panel" aria-label="Projects">
      <header className="home-panel-heading">
        <h2>
          <HomePageLink to="projects">
            <Folder size={17} /> Projects
          </HomePageLink>
        </h2>
        <div className="pr-tools">
          <button
            aria-label={list ? "Show project cards" : "Show project list"}
            onClick={() => setOverride({ from: layout, list: !list })}
          >
            {list ? <LayoutGrid size={15} /> : <List size={17} />}
          </button>
          <button className="pr-primary" aria-label="New project" disabled={!state} onClick={() => show()}>
            <Plus size={16} /> New
          </button>
        </div>
      </header>
      {query.isError && (
        <p role="alert">
          Couldn’t load projects. <button onClick={() => void query.refetch()}>Retry</button>
        </p>
      )}
      {query.isPending && <p>Loading projects…</p>}
      {state &&
        (cards.length ? (
          <div className="pr-cards" data-list={list}>
            {page.items.map((p) => (
              <article key={p.name}>
                <button className="pr-card" aria-label={"Open " + p.name} onClick={() => show(p)}>
                  <Cover p={p} />
                  <Progress p={p} tasks={groups.get(p.name) ?? []} today={today} reports={state.reports} />
                </button>
                {!p.repository && p.links.length > 0 && (
                  <a
                    className="pr-git"
                    href={p.links[0].url}
                    target="_blank"
                    rel="noreferrer"
                    title={p.links[0].label}
                    aria-label={p.links[0].label + " for " + p.name}
                  >
                    <ArrowUpRight size={16} />
                  </a>
                )}
                {p.repository && (
                  <a
                    className="pr-git"
                    href={"https://github.com/" + p.repository}
                    target="_blank"
                    rel="noreferrer"
                    title={p.repository}
                    aria-label={"GitHub for " + p.name}
                  >
                    <Github size={15} />
                  </a>
                )}
              </article>
            ))}
            {page.controls}
          </div>
        ) : (
          <div className="pr-empty">
            <Folder size={24} />
            <strong>Track your next release</strong>
            <span>Create a project or give a to-do a project name.</span>
            <button onClick={() => show()}>
              <Plus size={15} /> Create project
            </button>
          </div>
        ))}
      {session && (
        <Details
          projects={state?.projects}
          reports={state?.reports}
          session={session}
          companyId={companyId}
          items={state?.items ?? []}
          today={today}
          close={() => open(null)}
        />
      )}
    </section>
  );
}
