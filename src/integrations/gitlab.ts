import { digest } from "../files";
import { commitDay } from "../shared/repository-activity";
import { counted } from "../shared/wording";
import { credentialText } from "../shared/credential-text";
import { milestoneProof, type MilestoneProof } from "../shared/tracking";
import { clean, due, item, list, object, safeUrl, SourceFailure, type Context, type Obj } from "./common";

const root = "https://gitlab.com/api/v4/projects/";
const pageSize = 100;
const issueLimit = 500;
class Unverified extends Error {}
class TooManyIssues extends Error {}
class TooManyMilestones extends Error {}
function positive(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) throw new Unverified();
  return value;
}
const fingerprint = (values: unknown[]) => digest(["gitlab.com", ...values]).slice(0, 24);
const projectKey = (id: number) => fingerprint(["project", id]);
const changed = () =>
  new SourceFailure(
    "GitLab’s project identity changed. Check the path, disconnect this reader and add the intended project again.",
  );

// https://docs.gitlab.com/api/rest/#pagination
// Never send a token to a next URL. Verify the advertised page and request
// only the same fixed project endpoint with our own parameters.
function pageInfo(headers: Headers, expected: URL, page: number, length: number, prior?: number) {
  function count(key: string) {
    const value = headers.get(key);
    if (!value || !/^(?:0|[1-9]\d{0,8})$/.test(value)) throw new Unverified();
    return Number(value);
  }
  const total = count("x-total");
  if (total > issueLimit) throw new TooManyIssues();
  const pages = count("x-total-pages");
  if (
    (prior !== undefined && prior !== total) ||
    count("x-page") !== page ||
    count("x-per-page") !== pageSize ||
    (pages !== Math.ceil(total / pageSize) && !(total === 0 && pages === 1)) ||
    length !== Math.min(pageSize, total - (page - 1) * pageSize)
  )
    throw new Unverified();

  const more = page < pages;
  const next = headers.get("x-next-page");
  if (next !== null && next !== (more ? String(page + 1) : "")) throw new Unverified();
  const links = headers.get("link");
  if (!links && next === null) throw new Unverified();
  if (links) {
    const rels = new Set<string>();
    for (const part of links.split(/,\s*(?=<)/)) {
      const match = /^<([^>]+)>;\s*rel="(prev|next|first|last)"$/.exec(part.trim());
      if (!match || rels.has(match[2])) throw new Unverified();
      const [, href, rel] = match;
      rels.add(rel);
      const url = new URL(href);
      const n = rel === "next" ? page + 1 : rel === "prev" ? page - 1 : rel === "first" ? 1 : pages;
      if (
        url.origin !== expected.origin ||
        url.pathname !== expected.pathname ||
        url.username ||
        url.password ||
        url.hash ||
        url.searchParams.get("page") !== String(n) ||
        url.searchParams.getAll("page").length !== 1
      )
        throw new Unverified();
      for (const [k, v] of expected.searchParams) {
        if (k !== "page" && (url.searchParams.get(k) !== v || url.searchParams.getAll(k).length !== 1))
          throw new Unverified();
      }
      // GitLab expands a few defaults in its Link headers. Never follow the
      // supplied URL or accept a different filter as proof of the next page.
      for (const [key, value] of url.searchParams) {
        if (expected.searchParams.has(key)) continue;
        if (
          url.searchParams.getAll(key).length !== 1 ||
          !(
            (key === "id" && value === expected.pathname.split("/").at(-2)) ||
            (key === "state" && value === "all") ||
            (key === "with_labels_details" && value === "false")
          )
        )
          throw new Unverified();
      }
    }
    if (rels.has("next") !== more) throw new Unverified();
  }
  return { total, more };
}

// https://docs.gitlab.com/api/issues/#list-all-project-issues
// The project issue list includes group milestones. Deliberately measure
// only visible issues in this repository, excluding MRs, tasks and incidents.
async function proofs(ctx: Context, project: number, identity: string) {
  const title = ctx.config.gitlabTracking?.title;
  const url = new URL(root + project + "/issues");
  url.search = new URLSearchParams({
    milestone: title ?? "Any",
    issue_type: "issue",
    scope: "all",
    order_by: "created_at",
    sort: "desc",
    per_page: String(pageSize),
  }).toString();
  const groups = new Map<number, MilestoneProof>();
  const scopedNumbers = new Map<string, number>();
  const issues = new Set<number>();
  const numbers = new Set<number>();
  const recorded = new Date().toISOString();
  let total: number | undefined;
  let previous = Infinity;
  for (let page = 1; page <= issueLimit / pageSize; page++) {
    url.searchParams.set("page", String(page));
    let headers: Headers | undefined;
    const rows = list(
      await ctx.get(url.href, undefined, (value) => {
        headers = value;
      }),
    );
    if (!headers) throw new Unverified();
    const info = pageInfo(headers, url, page, rows.length, total);
    total = info.total;
    for (const row of rows) {
      const id = positive(row.id);
      const number = positive(row.iid);
      const created = typeof row.created_at === "string" ? Date.parse(row.created_at) : NaN;
      if (
        !Number.isFinite(created) ||
        created > previous ||
        issues.has(id) ||
        numbers.has(number) ||
        row.project_id !== project ||
        row.issue_type !== "issue" ||
        (row.state !== "opened" && row.state !== "closed")
      )
        throw new Unverified();
      previous = created;
      issues.add(id);
      numbers.add(number);
      const m = object(row.milestone);
      const mid = positive(m.id);
      const iid = positive(m.iid);
      const group = m.group_id != null;
      const owner = group ? positive(m.group_id) : project;
      if (
        (group ? m.project_id != null : m.project_id !== project) ||
        typeof m.title !== "string" ||
        !m.title ||
        m.title !== clean(m.title, 120) ||
        credentialText(m.title) ||
        (title && title !== m.title)
      )
        throw new Unverified();
      const key = fingerprint(["milestone", project, group ? "group" : "project", owner, mid]);
      // A project and its parent group may legitimately both have #4.
      // Within one owner a reused number means the pages disagree.
      const scope = (group ? "group/" : "project/") + owner + "/" + iid;
      if (scopedNumbers.has(scope) && scopedNumbers.get(scope) !== mid) throw new Unverified();
      scopedNumbers.set(scope, mid);
      let proof = groups.get(mid);
      if (!proof) {
        proof = {
          repository: ctx.target,
          number: iid,
          title: m.title,
          identity: key,
          closed: 0,
          open: 0,
          recorded,
          gitlab: { project: identity, reader: ctx.config.id, group },
        };
        groups.set(mid, proof);
      } else if (proof.identity !== key || proof.title !== m.title || proof.number !== iid)
        throw new Unverified();
      if (row.state === "closed") proof.closed++;
      else proof.open++;
    }
    if (!info.more) {
      if (issues.size !== total) throw new Unverified();
      if (groups.size > 100) throw new TooManyMilestones();
      return [...groups.values()].map((m) => milestoneProof.parse(m));
    }
  }
  throw new Unverified();
}

export async function gitlab(ctx: Context) {
  const { config, target, get, warnings } = ctx;
  const settings = config.gitlabTracking;
  let path = root + encodeURIComponent(target);
  let identity = ctx.gitlabIdentity;
  let projectId = 0;
  if (settings) {
    // https://docs.gitlab.com/api/projects/#retrieve-a-project
    const repo = object(await get(path));
    if (
      typeof repo.path_with_namespace !== "string" ||
      repo.path_with_namespace.toLowerCase() !== target.toLowerCase()
    )
      throw changed();
    try {
      projectId = positive(repo.id);
    } catch {
      throw new SourceFailure("GitLab didn’t confirm the project ID. Check access and refresh.");
    }
    const key = projectKey(projectId);
    if (identity && identity !== key) throw changed();
    identity = key;
    path = root + projectId;
  }
  const project = clean(target.split("/").at(-1), 48);
  function work(rows: Obj[], review: boolean) {
    return rows.map((row) => {
      if (identity) {
        const owner = review ? (row.target_project_id ?? row.project_id) : row.project_id;
        if (projectKey(positive(owner)) !== identity) throw changed();
        positive(row.id);
        positive(row.iid);
      }
      return item(review ? "review" : "issue", row.title, row.id, {
        project,
        detail: (review ? "!" : "#") + clean(row.iid),
        url: identity
          ? "https://gitlab.com/" + target + "/-/" + (review ? "merge_requests/" : "issues/") + row.iid
          : safeUrl(row.web_url),
        due: review ? null : due(row.due_date),
      });
    });
  }
  const issues = work(list(await get(path + "/issues?state=opened&per_page=50&order_by=updated_at")), false);
  if (issues.length === 50) warnings.push("Showing up to 50 recently updated issues.");
  const items = [...issues];
  let reviews: Obj[] | undefined;
  try {
    reviews = list(await get(path + "/merge_requests?state=opened&per_page=25"));
  } catch {
    warnings.push("Merge requests unavailable.");
  }
  if (reviews) {
    items.push(...work(reviews, true));
    if (reviews.length === 25) warnings.push("Showing up to 25 merge requests.");
  }
  if (!settings || !identity) return { summary: counted(items.length, "open item") + " in view", items };

  const summary = ["Verified GitLab project", counted(issues.length, "open issue")];
  if (reviews) summary.push(counted(reviews.length, "merge request"));
  // https://docs.gitlab.com/api/commits/#list-repository-commits
  try {
    const commits = list(await get(path + "/repository/commits?per_page=8"))
      .slice(0, 8)
      .map((row) => {
        const sha = row.id;
        const at = commitDay(row.committed_date);
        if (typeof sha !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha) || !at)
          throw new Unverified();
        return item("commit", "Commit " + sha.slice(0, 8), sha, {
          project,
          state: "closed",
          detail: at,
          url: "https://gitlab.com/" + target + "/-/commit/" + sha,
        });
      });
    items.push(...commits);
    summary.push(counted(commits.length, "recent commit"));
  } catch {
    warnings.push("Recent commits unavailable. Check repository read access.");
  }

  let milestones: MilestoneProof[] = [];
  if (settings.milestones) {
    try {
      milestones = await proofs(ctx, projectId, identity);
      summary.push(counted(milestones.length, "milestone"));
      if (!milestones.length)
        warnings.push("No visible issues matched. Check the milestone title and project access.");
    } catch (e) {
      const reason =
        e instanceof TooManyIssues
          ? settings.title
            ? "More than 500 issues match this title. Choose another milestone or use manual tracking."
            : "More than 500 milestone issues. Enter an exact milestone title to calculate progress."
          : e instanceof TooManyMilestones
            ? "More than 100 milestones matched. Enter an exact milestone title to calculate progress."
            : "GitLab issue counts couldn’t be verified. Check access, title and pagination.";
      warnings.push("Skipped milestone tracking. " + reason);
    }
  }
  return { summary: summary.join(" · ") + " in view", items, milestones, gitlabIdentity: identity };
}
