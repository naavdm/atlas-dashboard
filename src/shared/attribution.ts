import { folderSource } from "./reading-copies";
import type { Reading } from "./analytics";
import { projectRepositories, type Project } from "./projects";

type Evidence = { project: string; label: string; nameOnly?: boolean };
type Index = Map<string, Evidence[]>;

// Apply to deduplicated readings. The source values remain available to the
// rule editor and never change on disk. A renamed project keeps its mappings.
export function attributeReadings(rows: Reading[], projects: Project[] = []): Reading[] {
  return rows.map(projectMatcher(projects));
}

export function projectMatcher(projects: Project[] = []) {
  const paths: Index = new Map(),
    remotes: Index = new Map(),
    ids: Index = new Map();
  const names = new Map<string, string>();
  const add = (index: Index, key: string, value: Evidence) => {
    const group = index.get(key);
    if (group) group.push(value);
    else index.set(key, [value]);
  };
  for (const p of projects) {
    names.set(p.name.toLowerCase(), p.name);
    if (p.id) add(ids, p.id, { project: p.name, label: "Project ID" });
    for (const d of p.directories ?? []) {
      const duplicate = p.directories?.some((other) =>
        other.key !== d.key && other.label.toLowerCase() === d.label.toLowerCase()
      );
      add(paths, d.key, {
        project: p.name,
        label: "Directory · " + d.label + (duplicate ? " · " + d.key.slice(0, 8) : ""),
      });
    }
    const repos = projectRepositories(p);
    p.repoKeys?.forEach((key, i) => {
      if (repos[i]) add(remotes, key, { project: p.name, label: "Repository · " + repos[i] });
    });
  }
  return (row: Reading): Reading => {
    if (row.repoKey && !row.conflict) {
      const label = remotes.get(row.repoKey)?.[0]?.label;
      if (label) row = { ...row, repository: label.replace(/^Repository · /, "") };
    }
    if (row.assignmentConflict?.length)
      return {
        ...row,
        project: "",
        projectOverride: false,
        rule: undefined,
        projectCandidates: row.assignmentConflict,
        attribution: "Conflicting saved assignments",
      };
    if (row.projectOverride || (!row.origin && row.assigned && row.project))
      return { ...row, attribution: "Session assignment" };
    if (row.rule) return { ...row, attribution: "Saved project rule" };
    if (row.conflict)
      return {
        ...row,
        rule: undefined,
        project: "",
        projectCandidates: [],
        attribution: "Conflicting source records",
      };
    if (!row.origin) return { ...row, attribution: row.project ? "Manual entry" : "No project selected" };
    const source = row.sourceProject || "";
    const folderOnly = folderSource(row.source);
    const savedName = source && names.get(source.toLowerCase());
    const evidence: Evidence[] = [];
    // Readers provide the current directory first. A nested project wins
    // over a broader parent. Another source of evidence can still conflict.
    if (paths.size) {
      for (const path of row.pathKeys ?? []) {
        const match = paths.get(path);
        if (match) {
          evidence.push(...match);
          break;
        }
      }
    }
    if (row.repoKey) evidence.push(...(remotes.get(row.repoKey) ?? []));
    for (const label of row.directProjects ?? (source && !folderOnly ? [source] : [])) {
      evidence.push(...(ids.get(label) ?? []));
      const match = names.get(label.toLowerCase());
      if (match) evidence.push({ project: match, label: "Source project name", nameOnly: true });
    }
    const candidates = [...new Set(evidence.map((e) => e.project))];
    if (candidates.length > 1)
      return {
        ...row,
        project: "",
        projectCandidates: candidates,
        attribution: "Conflicting project matches",
      };
    // A provider can still report a retired name after a rename or removal.
    // A label can suggest a project or conflict with stronger evidence. It
    // cannot bind the same historical data to a new owner of the name.
    if (candidates.length === 1 && evidence.every((item) => item.nameOnly))
      return {
        ...row,
        project: "",
        projectCandidates: candidates,
        attribution: "Source label only · " + candidates[0],
      };
    if (candidates.length === 1)
      return { ...row, project: candidates[0], attribution: evidence.map((e) => e.label).join(" + ") };
    if (folderOnly && source) {
      return {
        ...row,
        project: "",
        projectCandidates: savedName ? [savedName] : [],
        attribution: "Folder label only · " + source,
      };
    }
    // Preserve independent provider labels in analytics, but flag an
    // unlinked label for review instead of creating a project implicitly.
    return {
      ...row,
      projectCandidates: [],
      attribution: source ? "Unlinked source project · " + source : "No project information",
    };
  };
}

// Project detail shows only plausible sessions. Include every reading of
// those sessions so the owner can see the full effect before assigning one.
export function projectReviewRows(rows: Reading[], name: string) {
  const keys = new Set<string>();
  for (const row of rows)
    if (row.origin && row.sessionKey && row.projectCandidates?.includes(name)) keys.add(row.sessionKey);
  return keys.size ? rows.filter((row) => row.origin && keys.has(row.sessionKey)) : [];
}

// Work on sessions, not individual records. A multi-model session can have
// thousands of readings. A correction applies to all of them after resync.
export function projectReview(rows: Reading[]) {
  const sessions = new Map<
    string,
    {
      row: Reading;
      candidates: Set<string>;
      linked: Set<string>;
      reasons: Set<string>;
      records: number;
      measured: number;
      tokens: number;
      needsReview: boolean;
    }
  >();
  let withoutSession = 0;
  for (const row of rows) {
    if (!row.origin) continue;
    const needsReview = !row.project || !!row.projectCandidates;
    if (!row.sessionKey) {
      if (needsReview) withoutSession++;
      continue;
    }
    const session = sessions.get(row.sessionKey) ?? {
      row,
      candidates: new Set<string>(),
      linked: new Set<string>(),
      reasons: new Set<string>(),
      records: 0,
      measured: 0,
      tokens: 0,
      needsReview: false,
    };
    session.records++;
    if (row.tokenState !== "missing") {
      session.tokens += row.total;
      session.measured++;
    }
    if (row.project) session.linked.add(row.project);
    for (const name of row.projectCandidates ?? []) session.candidates.add(name);
    if (needsReview) {
      session.needsReview = true;
      if (row.attribution) session.reasons.add(row.attribution);
    }
    sessions.set(row.sessionKey, session);
  }
  return {
    withoutSession,
    unresolved: [...sessions.values()].filter((s) => s.needsReview || s.linked.size > 1),
  };
}
