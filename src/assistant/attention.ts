import { nextStep, safe } from "./context";
import { changedDate } from "./references";
import type { Snapshot } from "./contracts";

// A projection over the same receipts that the owner can review. Reading this
// list never acknowledges work, visits a chat or fetches a transcript.
export function canShareJob(s: Snapshot, j: Snapshot["jobs"][number]) {
  return !!(
    s.settings.share &&
    (!j.codex || (s.settings.readCodex && s.settings.shareCodex)) &&
    (!j.browser || s.settings.shareBrowser)
  );
}

export type ReviewKind = "job" | "task" | "focus" | "chat" | "reference";
export type ReviewItem = {
  kind: ReviewKind;
  id: string;
  project: string;
  name: string;
  title: string;
  reason: string;
  next: string;
  at?: number;
  rank: number;
  score: number;
};
const hour = 3600000;
const twoHours = 2 * hour;
const jobReview = {
  uncertain: [0, "Outcome uncertain", "Verify the original receipt before sending anything else."],
  waiting_for_approval: [1, "Agent waiting for approval", "Check the request in its original session."],
  completed: [3, "Result awaiting review", "Check the original result before marking it verified."],
  draft: [4, "Unsent work draft", "Review the destination and prompt before deciding."],
} as const;
const sourceReason = {
  missing: "List missing",
  invalid: "List unreadable",
  expired: "List over a day old",
  account: "Account unconfirmed",
  mismatch: "No exact list match",
  older: "Conflicting dates",
  matched: "List matched",
} as const;
export function attention(s: Snapshot, project: string, model = false) {
  if (model && !s.settings.share) throw Error("Context sharing is off.");
  const now = s.brief.at;
  const projects = new Map(
    s.brief.projects.filter((p) => !project || p.key === project).map((p) => [p.key, p]),
  );
  const valid = (at?: number): at is number => !!at && at > 0 && at <= now && Number.isFinite(at);
  const priorities = [...projects.values()].flatMap((p) => {
    if (p.parked) return [];
    const report = p.report?.blockers[0];
    const blocked = !!p.blocked || p.stage === "blocked";
    const deadline = p.deadline;
    if (!blocked && !report && !deadline) return [];
    const reason = blocked
      ? "Blocked"
      : report
        ? "Reported blocker"
        : deadline?.date === s.brief.today
          ? "Due today"
          : "Past due";
    const next =
      blocked && !p.blocked
        ? "Confirm what is blocking this project before continuing."
        : blocked || report
          ? nextStep(p)
          : "Review the " + deadline!.kind.toLowerCase() + " — " + deadline!.title;
    return [
      {
        project: safe(p.name),
        reason,
        next: safe(next).slice(0, 200),
        reportDate: !blocked && report ? p.report?.at : undefined,
        due: deadline?.date,
      },
    ];
  });
  const items: ReviewItem[] = [];
  function add(
    kind: ReviewKind,
    id: string,
    key: string,
    title: string,
    at: number | undefined,
    rank: number,
    reason: string,
    next: string,
  ) {
    const p = projects.get(key);
    if (key ? !p : !!project) return;
    // A proposed resume is actionable even when automatic reads are paused.
    if (p?.parked && !(kind === "focus" && p.stage === "paused")) return;
    items.push({
      kind,
      id,
      project: key,
      name: p ? safe(p.name) : "Personal",
      title: safe(title),
      at: valid(at) ? at : undefined,
      rank,
      reason,
      next,
      score: p?.score ?? 0,
    });
  }
  for (const j of s.jobs) {
    if (j.review || !Object.hasOwn(jobReview, j.status) || (model && !canShareJob(s, j))) continue;
    const [rank, reason, next] = jobReview[j.status as keyof typeof jobReview];
    const at = Date.parse(j.events.at(-1)?.split(" · ")[0] ?? "");
    add("job", j.id, j.project, j.agent, valid(at) ? at : j.at, rank, reason, next);
  }
  for (const task of s.followUps ?? []) {
    if (task.state === "saved") continue;
    const checking = task.state === "checking";
    add(
      "task",
      task.id,
      task.project,
      task.title,
      task.at,
      checking ? 2 : task.dueDate && task.dueDate <= s.brief.today ? 3 : 5,
      checking ? "Task save unconfirmed" : "Task draft" + (task.dueDate ? " · Due " + task.dueDate : ""),
      checking
        ? "Check the original save before adding anything."
        : "Review this draft on the host before adding it to Tasks.",
    );
  }
  for (const f of s.focusChanges ?? []) {
    if (f.state === "saved") continue;
    add(
      "focus",
      f.id,
      f.project,
      "Project focus",
      f.at,
      f.state === "checking" ? 2 : 4,
      f.state === "checking" ? "Project change unconfirmed" : "Proposed change · " + f.choice,
      f.state === "checking"
        ? "Check the original project save."
        : "Review the proposed change on the host Dashboard.",
    );
  }
  const sources = [...projects.values()]
    .filter((p) => !p.parked)
    .map((p) => {
      const row = {
        name: safe(p.name),
        project: p.key,
        checked: 0,
        stale: 0,
        unavailable: 0,
        snapshots: 0,
        snapshotGaps: 0,
        oldestCheck: undefined as number | undefined,
        oldestSnapshot: undefined as number | undefined,
        reasons: new Map<string, number>(),
      };
      const issue = (label: string) => row.reasons.set(label, (row.reasons.get(label) ?? 0) + 1);
      const check = (source: string, at?: number, checked?: number) => {
        if (!valid(checked) || !valid(at) || at > checked) {
          row.unavailable++;
          issue(source + " unverified");
          return;
        }
        row.checked++;
        row.oldestCheck = Math.min(row.oldestCheck ?? checked, checked);
        if (now - checked > twoHours) {
          row.stale++;
          issue(source + " check over two hours old");
        }
      };
      if (s.settings.readCodex && (!model || s.settings.shareCodex))
        for (const d of s.desktopActivity ?? [])
          if (d.project === p.key) check("Codex", d.state === "saved" ? d.at : undefined, d.checked);
      if (!model || s.settings.shareChatGPT)
        for (const c of s.chatgpt ?? []) {
          if (c.project !== p.key || c.state === "paused" || c.state === "disabled") continue;
          check("ChatGPT", c.state === "unknown" ? undefined : c.updated, c.checked);
          if (c.state === "changed" && valid(c.updated) && valid(c.checked) && c.updated <= c.checked)
            add(
              "chat",
              c.thread,
              p.key,
              c.title,
              c.updated,
              6,
              "Newer ChatGPT date",
              "Check the original conversation. The local date alone cannot tell you what changed.",
            );
        }
      if (!model || s.settings.shareReferences)
        for (const r of s.references ?? []) {
          if (r.project !== p.key) continue;
          row.snapshots++;
          const usable = valid(r.observed) && valid(r.updated) && r.updated <= r.observed;
          if (usable) {
            row.oldestSnapshot = Math.min(row.oldestSnapshot ?? r.observed, r.observed);
            if (changedDate(r))
              add(
                "reference",
                r.thread,
                p.key,
                r.title,
                r.updated,
                6,
                "Newer imported date",
                "Check the original conversation. This is a snapshot only.",
              );
          }
          // Reading the same list again is never a new observation of the chats.
          const problem = !usable
            ? "Snapshot dates unconfirmed"
            : r.list && !s.config?.catalogue
              ? "List reader off"
              : r.list && r.list.state !== "matched"
                ? sourceReason[r.list.state]
                : now - r.observed > 24 * hour
                  ? "Snapshot over a day old"
                  : r.list && (!valid(r.list.checked) || now - r.list.checked > twoHours)
                    ? "List check overdue"
                    : "";
          if (problem) {
            row.snapshotGaps++;
            issue(problem);
          }
        }
      return row;
    })
    .filter((r) => r.checked + r.unavailable + r.snapshots > 0);
  const problems = (r: (typeof sources)[number]) => r.unavailable + r.stale + r.snapshotGaps;
  sources.sort((a, b) => problems(b) - problems(a));
  items.sort(
    (a, b) =>
      a.rank - b.rank ||
      b.score - a.score ||
      (a.at ?? Infinity) - (b.at ?? Infinity) ||
      String(a.id).localeCompare(String(b.id)),
  );
  const totals = sources.reduce(
    (sum, r) => ({
      checked: sum.checked + r.checked,
      stale: sum.stale + r.stale,
      unavailable: sum.unavailable + r.unavailable,
      snapshots: sum.snapshots + r.snapshots,
      snapshotGaps: sum.snapshotGaps + r.snapshotGaps,
    }),
    { checked: 0, stale: 0, unavailable: 0, snapshots: 0, snapshotGaps: 0 },
  );
  return { items, sources, totals, now, priorities };
}

// Keep identifiers, draft text, job bodies, chat titles and approval controls local.
export function spokenAttention(s: Snapshot, project: string, page = 1) {
  const { items, sources, totals, now, priorities } = attention(s, project, true);
  const start = (page - 1) * 3;
  const gaps = sources.filter((r) => r.reasons.size);
  const iso = (at?: number) => (at ? new Date(at).toISOString() : undefined);
  return {
    asOf: iso(now),
    scope:
      "Saved reviews across calls, independent of the last-call cutoff. Only permitted active sources, personal drafts when unscoped, and proposed project changes. A recent local check cannot confirm live progress. Imported dates are snapshots only.",
    openReviews: items.length,
    trackerPriorities: priorities.slice(start, start + 3),
    reviews: items
      .slice(start, start + 3)
      .map((r) => ({ project: r.name, reason: r.reason, recorded: iso(r.at), next: r.next })),
    sources: totals,
    projectsWithGaps: gaps.length,
    gaps: gaps.slice(start, start + 3).map((r) => ({
      project: r.name,
      issues: Object.fromEntries(r.reasons),
      oldestLocalCheck: iso(r.oldestCheck),
      oldestSnapshot: iso(r.oldestSnapshot),
    })),
    nextPage: Math.max(items.length, gaps.length, priorities.length) > start + 3 ? page + 1 : undefined,
  };
}

// Briefings include one lead. Only an explicit request gets the full review page.
export function reviewLead(s: Snapshot, project: string) {
  const result = spokenAttention(s, project);
  if (!result.openReviews && !result.projectsWithGaps && !result.trackerPriorities.length) return undefined;
  return {
    openReviews: result.openReviews,
    first: result.reviews[0],
    urgentTrackerItem: result.trackerPriorities[0],
    projectsWithGaps: result.projectsWithGaps,
  };
}
