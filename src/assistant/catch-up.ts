import { canShareJob, spokenAttention } from "./attention";
export { canShareJob } from "./attention";
import { nextStep, safe } from "./context";
import type { Snapshot } from "./contracts";

// Changes are derived from dated facts already in the current workspace.
// A lookup must never warm a feed, read chat content or acknowledge a notice.
type Entry = { source: string; at: number; text: string; work?: boolean; checked?: number };
const compact = (s: string) => {
  const line = safe(s).replace(/\s+/gu, " ").trim();
  return line.length > 180 ? line.slice(0, 179) + "…" : line;
};
const hour = 3600000;
export function catchUp(s: Snapshot, project: string, model = false) {
  if (model && !s.settings.share) throw Error("Context sharing is off.");
  const now = s.brief.at,
    anchor = s.settings.saveCalls && (!model || s.settings.shareMemory) ? s.lastSpeech : undefined;
  const fromCall = !!anchor && anchor > 0 && anchor <= now;
  const since = fromCall ? anchor! : now - 24 * hour;
  const inside = (stamp: number) => Number.isFinite(stamp) && stamp > since && stamp <= now;
  const projects = s.brief.projects.filter((p) => !p.parked && (!project || p.key === project));
  const rows = projects.map((p) => {
    const entries: Entry[] = [];
    const dated = (source: string, at: number, text: string, work?: boolean, checked?: number) => {
      if (inside(at)) entries.push({ source, at, text: compact(text), work, checked });
    };
    if (p.last) dated("Check-in", Date.parse(p.last.at), p.last.update || p.last.next || "Tracker check-in");
    if (p.report) dated("Approved report", Date.parse(p.report.at), p.report.by + " · " + p.report.summary);
    const tasks = p.taskActivity?.filter((t) => inside(t.at)) ?? [];
    if (tasks.length) {
      const summary = (["completed", "reopened", "added"] as const).flatMap((kind) => {
        const count = tasks.filter((t) => t.kind === kind).length;
        return count ? [count + " " + (count === 1 ? "task" : "tasks") + " " + kind] : [];
      });
      dated("Tasks", Math.max(...tasks.map((t) => t.at)), summary.join(", "));
    }
    const desktop = s.settings.readCodex && (!model || s.settings.shareCodex);
    const chats = !model || s.settings.shareChatGPT;
    const coverage = { checked: 0, unknown: 0, old: 0, earliest: now };
    const usable = (at: number | undefined, checked: number | undefined) => {
      if (!checked || !at || at <= 0 || at > checked || checked > now) {
        coverage.unknown++;
        return false;
      }
      coverage.checked++;
      coverage.earliest = Math.min(coverage.earliest, checked);
      if (checked <= since || now - checked > 2 * hour) coverage.old++;
      return true;
    };
    if (desktop)
      for (const d of s.desktopActivity ?? []) {
        if (d.project !== p.key) continue;
        if (usable(d.state === "saved" ? d.at : undefined, d.checked))
          dated("Saved Codex reply", d.at!, d.title, true, d.checked);
      }
    if (chats)
      for (const c of s.chatgpt ?? []) {
        if (c.project !== p.key || c.state === "disabled" || c.state === "paused") continue;
        // "Reviewed" is a different question from "changed since the cutoff".
        if (usable(c.state !== "unknown" ? c.updated : undefined, c.checked))
          dated("ChatGPT timestamp", c.updated!, c.title, true, c.checked);
      }
    if (!model || s.settings.shareReferences)
      for (const r of s.references ?? []) {
        if (r.project === p.key && r.updated <= r.observed && r.observed <= now)
          dated("Imported ChatGPT timestamp", r.updated, r.title, true, r.observed);
      }
    let receipt: Entry | undefined;
    for (const j of s.jobs) {
      if (
        j.project !== p.key ||
        (j.codex && !desktop) ||
        (model && !canShareJob(s, j)) ||
        ["draft", "paused", "untracked", "discarded"].includes(j.status)
      )
        continue;
      const at = Date.parse(j.events.at(-1)?.split(" · ")[0] ?? "");
      if (j.review && inside(j.review.at)) {
        dated(
          "Work review",
          j.review.at,
          j.agent + (j.review.outcome === "verified" ? " · marked verified" : " · follow-up requested"),
          true,
        );
      } else if (inside(at)) {
        const needs = ["blocked", "failed", "uncertain", "waiting_for_approval"].includes(j.status);

        dated(
          "Work receipt",
          at,
          j.agent +
            " · " +
            (j.status === "completed" && !j.review
              ? "reported complete, review pending"
              : j.status.replaceAll("_", " ")),
          true,
        );
        if (needs && (!receipt || receipt.at < at)) receipt = entries.at(-1);
      }
    }
    const urgent = !!receipt;
    entries.sort((a, b) => b.at - a.at);
    if (receipt) {
      entries.splice(entries.indexOf(receipt), 1);
      entries.unshift(receipt);
    }
    const next = urgent ? "Check the work receipt before sending anything else." : compact(nextStep(p));
    return {
      key: p.key,
      name: compact(p.name),
      priority: p.score + (urgent ? 100 : 0),
      reason: urgent ? "Check work" : compact(p.reason),
      next,
      entries,
      coverage,
    };
  });
  const changed = rows
    .filter((r) => r.entries.length)
    .sort((a, b) => b.priority - a.priority || b.entries[0].at - a.entries[0].at);
  const checked = rows.reduce((n, r) => n + r.coverage.checked, 0);
  return {
    since,
    now,
    fromCall,
    active: rows.length,
    references:
      model && !s.settings.shareReferences
        ? 0
        : (s.references ?? []).filter((r) => projects.some((p) => p.key === r.project)).length,
    waiting:
      !s.config?.catalogue || (model && !s.settings.shareReferences)
        ? 0
        : (s.references ?? []).filter((r) => r.attempted && projects.some((p) => p.key === r.project)).length,
    changed,
    checked,
    oldest: checked ? Math.min(...rows.map((r) => r.coverage.earliest)) : undefined,
    unknown: rows.reduce((n, r) => n + r.coverage.unknown, 0),
    old: rows.reduce((n, r) => n + r.coverage.old, 0),
  };
}
export function spokenCatchUp(s: Snapshot, project: string) {
  const c = catchUp(s, project, true);
  const outstanding = spokenAttention(s, project);
  return {
    basis: c.fromCall
      ? "Since last saved words of previous call across all projects"
      : "Past 24 hours only. No permitted saved call time available.",
    since: new Date(c.since).toISOString(),
    asOf: new Date(c.now).toISOString(),
    scope:
      "Dated local records for active projects only. No chat opened. A timestamp says nothing about content. A saved reply or receipt does not prove work was verified. Mention any gaps. Never infer no work occurred.",
    activeProjects: c.active,
    reviewsAcrossCalls: outstanding.openReviews,
    projectsWithSourceGaps: outstanding.projectsWithGaps,
    importedReferencesWithoutLiveVerification: c.references,
    awaitingDesktopMatch: c.waiting,
    projectsWithUpdates: c.changed.length,
    cachedChats: { checked: c.checked, unknown: c.unknown, stale: c.old, oldestCheck: c.oldest },
    highlights: c.changed.slice(0, 3).map((r) => ({
      name: r.name,
      reason: r.reason,
      next: r.next,
      records: r.entries.length,
      evidence: r.entries.slice(0, 3).map(({ source, at, text, checked }) => ({
        source,
        date: new Date(at).toISOString(),
        text,
        checked,
      })),
    })),
  };
}
// Keep the local shortcut narrow. Multi-part instructions and ambiguous topics
// must never be treated as permission to act on a different project.
export function catchUpIntent(text: string, s: Snapshot, current: string) {
  const phrase = text
    .toLowerCase()
    .trim()
    .replace(/[.?!]+$/, "")
    .trim();
  if (
    /^(?:which (?:of my )?projects are (?:out of date|stale)|which projects need (?:a )?(?:source )?checks?)$/u.test(
      phrase,
    )
  )
    return { project: "", attention: true, sources: true };
  if (
    /^(?:what(?:[’']s| is) still waiting for my approval|what(?:[’']s| is) waiting for my approval)$/u.test(
      phrase,
    )
  )
    return { project: current, attention: true };
  const day =
    /^(?:what needs (?:me|my attention) today|what(?:[’']s| is) (?:on (?:my |the )?(?:calendar|schedule|agenda)(?: today)?|my plan (?:for )?today)|show (?:me )?(?:my )?(?:day|today[’']s plan)|what (?:can i (?:fit in|do) (?:in )?(?:the )?(?:next )?|fits in (?:the )?(?:next )?)([0-9]{1,4}) minutes?)(?: (?:for|on|in) (.+))?$/u.exec(
      phrase,
    );
  if (day) {
    const minutes = day[1] === undefined ? 0 : Number(day[1]);
    if (day[1] && (minutes < 1 || minutes > 720)) return { error: "Choose between 1 and 720 minutes." };
    const target = day[2];
    if (!target || target === "all projects" || target === "my projects")
      return { project: target ? "" : current, attention: true, dayMinutes: minutes };
    const matches = s.brief.projects.filter((p) => p.name.toLowerCase() === target && !p.parked);
    if (matches.length !== 1) return { error: "Choose one exact active project for today’s plan." };
    return { project: matches[0].key, attention: true, dayMinutes: minutes };
  }
  const review =
    /^(?:what needs (?:me|my (?:attention|review|approval))|what(?:[’']s| is) (?:still )?(?:waiting (?:for|on) me|pending|outstanding)|what (?:still )?needs (?:review|approval)|what do i need to (?:review|approve)|what(?:[’']s| is) (?:out of date|stale)|check (?:my )?sources)(?: (?:in|on|for|across) (.+))?$/u.exec(
      phrase,
    );
  if (review) {
    const target = review[1];
    if (!target || target === "all projects" || target === "my projects")
      return { project: target ? "" : current, attention: true };
    const matches = s.brief.projects.filter((p) => p.name.toLowerCase() === target);
    if (matches.length === 1) return { project: matches[0].key, attention: true };
    if (matches.length > 1) return { error: "Choose one exact project to review." };
    if (!/\b(?:and|then)\b/u.test(target))
      return { error: "I couldn’t match that project. Use its name from Projects." };
    return;
  }
  const since = / since (?:(?:our |the )?last call|we (?:last )?(?:spoke|talked))$/u;
  const subject = phrase.replace(since, "");
  const match =
    /^(?:catch me up|catch up|what(?:[’']s| has)? changed|what(?:[’']s| is) new)(?: (?:in|on|for|across) (.+))?$/u.exec(
      subject,
    );
  if (!match) return;
  if (!match[1]) return { project: current };
  if (match[1] === "all projects" || match[1] === "my projects") return { project: "" };
  // Preserve direct single-project questions, which include detailed source replies.
  if (!phrase.startsWith("catch ") && subject === phrase) return;
  const hits = s.brief.projects.filter((p) => p.name.toLowerCase() === match[1]);
  if (hits.length === 1) return { project: hits[0].key };
  if (hits.length > 1) return { error: "Choose a single project to review its changes." };
}
