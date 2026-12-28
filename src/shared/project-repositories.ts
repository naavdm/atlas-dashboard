import type { Connection, ExternalItem } from "./connections";
import { gitlabMatches, verifiedGitlab } from "./gitlab";
import { canonicalRepository } from "./project-path";
import { projectRepositories, type Project } from "./projects";
import { commitsInView } from "./repository-activity";
import { sourceHealth } from "./status-checks";

export function remoteName({ config: c }: Connection) {
  const host =
    c.source === "github"
      ? "github.com"
      : c.source === "gitlab"
        ? "gitlab.com"
        : c.source === "bitbucket"
          ? "bitbucket.org"
          : "";
  return host && canonicalRepository(host + "/" + c.target);
}

// Keep the project's own link order, including any URL-only repositories.
// A repository name, mount point, reader label or issue title is never a link.
export function linkedRepositories(project: Project, sources: Connection[]) {
  const map = new Map<string, Connection[]>(projectRepositories(project).map((remote) => [remote, []]));
  if (!map.size) return [];
  for (const source of sources) map.get(remoteName(source))?.push(source);
  if (![...map.values()].some((rows) => rows.length)) return [];
  return [...map].map(([remote, readers]) => ({ remote, readers }));
}

type RepositoryLink = ReturnType<typeof linkedRepositories>[number];
type Gate = "review" | "verify" | "identity" | "offline" | "read";

// Older GitLab URL-only links remain valid until verification is requested.
// A verified link can never fall back to a reader that only shares the path.
function gate(project: Project, source: Connection, now: number): Gate {
  if (!source.config.enabled || source.auth === "needed") return "offline";
  // Provider APIs take a name, not a clone URL. A literal ".git" suffix
  // must not give a different repository the same sample via URL cleanup.
  if (!remoteName(source).endsWith("/" + source.config.target.toLowerCase())) return "identity";
  if (!gitlabMatches(project, source)) return verifiedGitlab(source) ? "review" : "verify";
  if (!source.data || !source.updated || source.updated < 0 || source.updated > now + 60_000)
    return "offline";
  if (source.config.source !== "gitlab") {
    // GitHub and Bitbucket return the full repository name in a status
    // item. Never use a renamed, truncated or missing name as confirmation.
    const headers = source.data.items.filter((t) => t.kind === "status");
    if (!headers.length || headers.some((t) => t.title.toLowerCase() !== source.config.target.toLowerCase()))
      return "identity";
  }
  return "read";
}

// Separate the age of a read, its coverage and the outcomes it observed.
// A successful repository read says nothing about the health of its builds.
export function repositoryView(
  project: Project,
  link: RepositoryLink,
  now: number,
  refresh: string,
  choice?: string,
) {
  const linked = projectRepositories(project).includes(link.remote);
  const readers = link.readers
    .filter((source) => linked && remoteName(source) === link.remote)
    .map((source) => {
      const access = gate(project, source, now);
      const health = sourceHealth(source, now, refresh);
      const rank = access === "read" ? (health.current ? 0 : 1) : source.config.enabled ? 2 : 3;
      return { source, access, health, rank };
    })
    .sort((a, b) => a.rank - b.rank || (b.source.updated ?? 0) - (a.source.updated ?? 0));
  // Evidence from two readers can reflect very different permissions.
  // Never sum them or silently switch sources while inspecting a feed.
  const [first, second] = readers;
  const tied =
    first?.access === "read" &&
    second?.access === "read" &&
    first.rank === second.rank &&
    first.source.updated === second.source.updated;
  const primary = choice ? readers.find((r) => r.source.config.id === choice) : tied ? undefined : first;
  const sample = primary?.access === "read" ? repositorySample(primary.source) : undefined;
  const identities = new Set(readers.map((r) => verifiedGitlab(r.source)).filter(Boolean));
  return { readers, primary, sample, conflict: identities.size > 1 };
}

function repositorySample(source: Connection) {
  const data = source.data!;
  const byKey = new Map<string, ExternalItem>();
  const conflicts = new Set<string>();
  for (const item of data.items) {
    if (conflicts.has(item.key)) continue;
    const before = byKey.get(item.key);
    if (!before) byKey.set(item.key, item);
    else if (JSON.stringify(item) !== JSON.stringify(before)) {
      byKey.delete(item.key);
      conflicts.add(item.key);
    }
  }
  const items = [...byKey.values()];
  const reviews = items.filter((t) => t.kind === "review" && t.state === "open").length;
  const issues = items.filter((t) => t.kind === "issue" && t.state === "open").length;
  const builds = items.filter((t) => t.kind === "build");
  const failed = builds.filter((t) => t.state === "failed").length;
  const pending = builds.filter((t) => t.state === "pending").length;
  const releases = items.filter((t) => t.kind === "release").length;
  const day = new Date(source.updated!).toISOString().slice(0, 10);
  const commits = commitsInView([{ ...source, data: { ...data, items } }], source.updated!, false);
  const newest = commits.find((row) => row.day && row.day <= day)?.day;
  const partial = !!conflicts.size || data.warnings.some((w) => !w.startsWith("Showing "));
  return {
    items,
    issues,
    reviews,
    runs: builds.length,
    failed,
    pending,
    releases,
    commits: commits.length,
    newest,
    partial,
    omitted: conflicts.size,
  };
}
