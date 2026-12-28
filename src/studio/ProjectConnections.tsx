import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { connectionInfo, providers, type Connection, type Connections } from "@shared/connections";
import { gitlabMatches, verifiedGitlab } from "@shared/gitlab";
import { projectRepositories, type Project } from "@shared/projects";
import { sourceHealth } from "@shared/status-checks";
import { linkedRepositories } from "@shared/project-repositories";
import { jumpProject } from "./ProjectSections";
import { ConnectionSetup, integrationBlock } from "./IntegrationPage";
import { remoteName } from "./ProjectLinks";
import { useStudio } from "./state";
import { Fold } from "./ui";

const trackers = ["codex", "claude", "hermes"] as const;
const forge = (r: string) =>
  r.startsWith("github.com/")
    ? "github"
    : r.startsWith("gitlab.com/")
      ? "gitlab"
      : r.startsWith("bitbucket.org/")
        ? "bitbucket"
        : undefined;

type Selection = {
  source: NonNullable<ReturnType<typeof forge>> | (typeof trackers)[number];
  target?: string;
  connectionId?: string;
};

function folderState(row: Connection) {
  return row.config.pathMatching ? "Matching on" : "Matching off";
}

// A saved URL or folder fingerprint never authorizes a read. Open the existing
// connection form only on request, and keep its verification on this page.
export function ProjectConnections({ project, data }: { project: Project; data?: Connections }) {
  const { masked, workspace, now, prefs } = useStudio();
  const [dialog, open] = useState<Selection>();
  const remotes = projectRepositories(project);
  const folders = !!project.directories?.length;
  if (masked || !data || (!remotes.length && !folders)) return null;

  const status = (row: Connection) => sourceHealth(row, now, prefs.refresh).label;
  const repositoryRows = remotes.map((remote) => {
    const source = forge(remote);
    if (!source) return null;
    const target = remote.slice(remote.indexOf("/") + 1);
    const matches = data.sources.filter((s) => remoteName(s) === remote);
    const action = (row: Connection) =>
      "Manage " + (matches.length > 1 ? row.config.label : providers[source]) + " · " + status(row);
    const blocked = integrationBlock(source, data);
    // Share validation with the provider. A valid project URL can exceed a
    // narrower provider limit. ConnectionSetup creates its own connection ID.
    const supported = connectionInfo.safeParse({
      source,
      target,
      label: providers[source],
      id: workspace.id,
      minutes: 15,
      enabled: true,
    }).success;
    return (
      <div key={remote} className="st-source-note" tabIndex={-1} id={"repo-options-" + remote}>
        <small>Repository · {remote}</small>
        {blocked || !supported ? (
          <small>
            {blocked || "Link only. This repository path is outside the connector’s supported format."}
          </small>
        ) : matches.length ? (
          matches.map((row) => (
            <div className="st-source-note" key={row.config.id}>
              <button
                type="button"
                className="st-link"
                data-repo-reader={row.config.id}
                onClick={() => open({ source, connectionId: row.config.id })}
                aria-label={action(row) + " · " + target}
              >
                {action(row)} <ArrowUpRight size={14} />
              </button>
              {!gitlabMatches(project, row) && row.config.enabled && (
                <small className="st-warn">
                  {verifiedGitlab(row)
                    ? "Confirm this GitLab project under Edit project → More repositories and directories."
                    : "Refresh and verify the GitLab project before its work can appear."}
                </small>
              )}
            </div>
          ))
        ) : (
          <button
            type="button"
            className="st-link"
            onClick={() => open({ source, target })}
            aria-label={"Connect " + providers[source] + " · " + target}
          >
            Connect {providers[source]} <ArrowUpRight size={14} />
          </button>
        )}
      </div>
    );
  });

  const folderControls =
    folders &&
    (integrationBlock("codex", data) ? (
      <small>To match AI sessions by folder, open Atlas on the computer that recorded the work.</small>
    ) : (
      <>
        <small>
          Turn on <strong>Match project folders</strong> for an AI source to match past and future sessions
          across all projects. Atlas compares fingerprints without opening your project folders.
        </small>
        <div className="st-tools">
          {trackers.map((source) => {
            const rows = data.sources.filter((s) => s.config.source === source);
            if (!rows.length)
              return (
                <button type="button" key={source} className="st-link" onClick={() => open({ source })}>
                  Connect {providers[source]} <ArrowUpRight size={14} />
                </button>
              );
            return rows.map((row) => (
              <button
                type="button"
                className="st-link"
                key={row.config.id}
                onClick={() => open({ source, connectionId: row.config.id })}
              >
                {row.config.label} · {folderState(row)} · {status(row)} <ArrowUpRight size={14} />
              </button>
            ));
          })}
        </div>
      </>
    ));
  const setup = (
    <>
      {repositoryRows}
      {remotes.length > 0 && (
        <small>Repository access is read-only. You decide what to copy into Tasks.</small>
      )}
      {folderControls}
    </>
  );
  return (
    <>
      {remotes.length === 1 && !folders ? (
        <div className="st-source-note">{setup}</div>
      ) : (
        <Fold title={!remotes.length ? "Match AI sessions by folder" : "Project connections"}>{setup}</Fold>
      )}
      {remotes.length > 1 && linkedRepositories(project, data.sources).length > 0 && (
        <button type="button" className="st-link" onClick={() => jumpProject("repositories")}>
          View repository activity <ArrowUpRight size={14} />
        </button>
      )}
      {dialog && <ConnectionSetup {...dialog} close={() => open(undefined)} />}
    </>
  );
}
