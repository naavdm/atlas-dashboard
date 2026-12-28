import { useState } from "react";
import { ArrowUpRight, ChevronDown, GitBranch } from "lucide-react";
import type { Connections } from "@shared/connections";
import { connectionAdvice } from "@shared/connection-health";
import type { Project } from "@shared/projects";
import { linkedRepositories, repositoryView } from "@shared/project-repositories";
import { counted } from "@shared/wording";
import { dateStamp, dayLabel, useStudio } from "./state";
import { SourceNote } from "./connections";
import { SourceItems } from "./Imports";
import { Panel } from "./ui";
import "./project-repositories.css";

type View = ReturnType<typeof repositoryView>;
type Link = ReturnType<typeof linkedRepositories>[number];

function showOptions(remote: string, id?: string) {
  // Focus the existing connection form trigger. Neither viewing nor
  // selecting a repository should request or refresh provider access.
  const row = document.getElementById("repo-options-" + remote);
  if (!row) return;
  const fold = row.closest("details");
  if (fold) fold.open = true;
  const buttons = Array.from(row.querySelectorAll("button"));
  const target = id
    ? (buttons.find((b) => b.dataset.repoReader === id) ?? row)
    : buttons.length === 1
      ? buttons[0]
      : row;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "center" });
}

function readLabel({ readers, primary, sample }: View) {
  if (!readers.length) return "Link only";
  if (!primary) return "Choose a connection";
  const { access, health } = primary;
  if (access === "review") return "Review GitLab link";
  if (access === "verify") return health.current ? "Verify GitLab" : "Verify GitLab · " + health.label;
  if (access === "identity") return "Check repository name";
  if (!health.current) return health.label;
  if (!sample) return "No verified reading";
  return sample.partial ? "Partial read" : "";
}

function Signals({ sample: s }: { sample: NonNullable<View["sample"]> }) {
  const available = [
    s.issues && counted(s.issues, "open issue"),
    s.reviews && counted(s.reviews, "open review"),
    s.releases && counted(s.releases, "release"),
  ]
    .filter(Boolean)
    .join(" · ");
  const activity = [
    s.newest
      ? "Commit · " + dayLabel(s.newest, true) + " UTC"
      : s.commits
        ? counted(s.commits, "commit") + " · date unavailable"
        : "",
    s.runs && counted(s.runs, "run"),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      {!!available && <small>{available}</small>}
      {!!activity && <small>{activity}</small>}
      {(s.failed > 0 || s.pending > 0) && (
        <small className="st-warn">
          {[s.failed && counted(s.failed, "failed run"), s.pending && counted(s.pending, "pending run")]
            .filter(Boolean)
            .join(" · ")}{" "}
          in sample
        </small>
      )}
      {!available && !activity && !s.partial && <small>No recent items returned</small>}
    </>
  );
}

function RepositoryRow({ project, link, edit }: { project: Project; link: Link; edit: () => void }) {
  const { now, prefs } = useStudio();
  const [choice, choose] = useState("");
  const [visited, visit] = useState(false);
  const view = repositoryView(project, link, now, prefs.refresh, choice);
  const { readers, primary, sample } = view;
  const { remote } = link;
  const [host, ...path] = remote.split("/");
  const provider = host === "github.com" ? "GitHub" : host === "gitlab.com" ? "GitLab" : "Bitbucket";
  const label = readLabel(view);
  const selected = primary?.source;
  const advice = primary?.access === "offline" && connectionAdvice(primary.source, now, prefs.refresh);
  const pathOnly = sample && selected?.config.source === "gitlab" && !selected.config.gitlabTracking;
  const names = readers.map(({ source }) => source.config.label.toLowerCase());
  const ambiguous = new Set(names).size !== names.length;
  const showPicker = readers.length > 1 || (!primary && readers.length > 0);
  const stamp = sample && selected?.updated ? dateStamp(selected.updated) : "";
  return (
    <details
      className="st-fold project-repository"
      onToggle={(e) => {
        if (!e.currentTarget.open) return;
        visit(true);
        // Refreshes must not change the account beneath an open task draft.
        if (!choice && selected) choose(selected.config.id);
      }}
    >
      <summary>
        <span className="project-repo-summary">
          <span className="st-between">
            <strong>{path.join("/")}</strong>
            <small>{provider}</small>
          </span>
          {sample && primary?.health.current && <Signals sample={sample} />}
          <small className={label && label !== "Link only" && label !== "Paused" ? "st-warn" : ""}>
            {[
              label,
              pathOnly && "Path match only",
              stamp && "Read " + stamp,
              readers.length > 1 && counted(readers.length, "connection"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </span>
        <ChevronDown size={16} aria-hidden />
      </summary>
      <div className="st-stack">
        {showPicker && (
          <>
            <label>
              Connection for {path.join("/")}
              <select value={selected?.config.id ?? ""} onChange={(e) => choose(e.target.value)}>
                {!selected && <option value="">Choose a connection…</option>}
                {readers.map(({ source, health }) => (
                  <option key={source.config.id} value={source.config.id}>
                    {ambiguous && source.config.id.slice(0, 6) + " · "}
                    {source.config.label} · {health.label}
                  </option>
                ))}
              </select>
            </label>
            <small>
              {view.conflict
                ? "Different GitLab identities were reported. Verify the intended project."
                : "Each connection can see different items. Only the selected sample is shown."}
            </small>
          </>
        )}
        {selected && !showPicker && <small>Connection · {selected.config.label}</small>}
        {advice && <small>{advice}</small>}
        {primary?.access === "identity" && (
          <small>
            The returned repository name could not be matched to this link. Check the connection before using
            its work.
          </small>
        )}
        {primary?.access === "review" && (
          <>
            <small>
              Confirm the project under More repositories and directories before showing its work.
            </small>
            <button type="button" className="st-link" onClick={edit}>
              Review GitLab repository
            </button>
          </>
        )}
        {primary?.access === "verify" && (
          <small>Refresh and verify the linked GitLab project before viewing its work.</small>
        )}
        {pathOnly && (
          <small>
            This GitLab connection matches by name. Enable project verification in connection options to
            protect against a reused path.
          </small>
        )}
        {!readers.length && (
          <small>This link does not authorize a read. Review connection options to load activity.</small>
        )}
        <button
          type="button"
          className="st-link"
          aria-label={"Connection options · " + provider + " · " + path.join("/")}
          onClick={() => showOptions(remote, selected?.config.id)}
        >
          Connection options <ArrowUpRight size={14} aria-hidden />
        </button>
        {selected && sample && (
          <>
            {!primary?.health.current && (
              <small className="st-warn">Saved sample only · {stamp}. Refresh to check for changes.</small>
            )}
            <SourceNote source={selected} />
            {!!sample.omitted && (
              <small className="st-warn">
                Conflicting items were omitted. Refresh the connection to check them.
              </small>
            )}
            {selected.data?.summary &&
              sample.items.length === selected.data.items.length &&
              !sample.partial && <small>{selected.data.summary}</small>}
            {visited && sample.items.length > 0 && (
              <SourceItems
                key={selected.config.id}
                targetProject={project.name}
                items={sample.items.map((item) => ({ source: selected, item }))}
              />
            )}
          </>
        )}
      </div>
    </details>
  );
}

export function ProjectRepositories({
  project,
  data,
  edit,
}: {
  project: Project;
  data?: Connections;
  edit: () => void;
}) {
  const { masked } = useStudio();
  if (masked || !data) return null;
  const links = linkedRepositories(project, data.sources);
  if (!links.length) return null;
  return (
    <Panel title="Repository activity" anchor="project-repositories" icon={GitBranch}>
      <small>
        Recent samples only. Run results describe individual builds. Open a repository to check coverage and
        copy work into Tasks.
      </small>
      {links.map((link) => (
        <RepositoryRow key={link.remote} project={project} link={link} edit={edit} />
      ))}
    </Panel>
  );
}
