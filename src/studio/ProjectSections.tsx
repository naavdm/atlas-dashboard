import { useState } from "react";
import { ArrowDown, ArrowUpRight, ListTree } from "lucide-react";
import { projectRepositories, type Project } from "@shared/projects";
import { linkedRepositories } from "@shared/project-repositories";
import type { projectTaskGroups } from "@shared/project-work";
import { localReleases } from "@shared/project-releases";
import type { Todos } from "@shared/todos";
import { counted } from "@shared/wording";
import { Modal } from "./ui";
import { useStudio } from "./state";
import { compact, useMoney } from "./analytics";
import type { ProjectUsageData } from "./ProjectUsage";
import "./project-sections.css";

export type Groups = ReturnType<typeof projectTaskGroups>;
export type TaskScope = keyof Groups;
export const taskLabels: Record<TaskScope, string> = {
  all: "All tasks",
  open: "Open",
  doing: "In progress",
  blocked: "Blocked",
  overdue: "Overdue",
  done: "Done",
};

type Section = "progress" | "incoming" | "tasks" | "steps" | "effort" | "notebook" | "activity" | "reports" | "links" | "repositories";
export function jumpProject(section: Section) {
  // A review can open from the section picker or an attention link.
  // Wait until the dialog restores its trigger before moving focus.
  requestAnimationFrame(() => {
    const target = document.getElementById("setting-project-" + section);
    if (!target) return;
    const fold = target.closest("details");
    if (fold) fold.open = true;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
  });
}

export function ProjectSections({
  project: p,
  data,
  groups,
  pending,
  usage,
  showTasks,
  showSteps,
  releases,
}: {
  project: Project;
  data: Todos;
  groups: Groups;
  pending: number;
  usage: ProjectUsageData;
  showTasks: (scope: TaskScope) => void;
  showSteps: (late: boolean) => void;
  releases?: () => void;
}) {
  const [open, show] = useState(false);
  const { masked } = useStudio();
  const repositories = open && !masked && linkedRepositories(p, usage.sources.data?.sources ?? []);
  const items: { label: string; detail: string; section: Section }[] = open
    ? [
        { label: "Project tasks", detail: groups.open.length + " open", section: "tasks" },
        {
          label: "Milestones",
          detail: p.milestones.filter((m) => !m.done).length + " remaining",
          section: "steps",
        },
        {
          label: "Effort and cost",
          detail: usage.sums.tokenCount
            ? (usage.sums.partialCount ? "≥ " : "") + compact(usage.sums.tokens) + " tokens"
            : "Time and AI",
          section: "effort",
        },
        { label: "Project notebook", detail: "Goals and decisions", section: "notebook" },
        { label: "Project activity", detail: "Progress and history", section: "activity" },
        ...(repositories && repositories.length
          ? [
              {
                label: "Repository activity",
                detail: "Reviews and checks",
                section: "repositories" as const,
              },
            ]
          : []),
        {
          label: "Agent reports",
          detail: pending ? pending + " pending" : "Review evidence",
          section: "reports",
        },
        {
          label: "Repository and links",
          detail: counted(projectRepositories(p).length, "repository", "repositories"),
          section: "links",
        },
      ]
    : [];
  return (
    <>
      <button
        className="st-btn project-open-sections"
        aria-label="Project sections"
        title="Project sections"
        aria-haspopup="dialog"
        type="button"
        onClick={() => show(true)}
      >
        <ListTree size={16} />
        <span>Sections</span>
      </button>
      {open && (
        <Modal title="Project sections" close={() => show(false)}>
          <div className="project-index">
            {items.map(({ label, detail, section }, i) => (
              <button
                type="button"
                className="st-row"
                key={section}
                data-focus={i === 0 ? "" : undefined}
                onClick={() => {
                  show(false);
                  if (section === "tasks") showTasks("all");
                  else if (section === "steps") showSteps(false);
                  else jumpProject(section);
                }}
              >
                <span className="grow">{label}</span>
                <small>{detail}</small>
                <ArrowDown size={14} aria-hidden />
              </button>
            ))}
            {releases && (
              <button
                className="st-row"
                type="button"
                aria-haspopup="dialog"
                onClick={() => {
                  show(false);
                  releases();
                }}
              >
                <span className="grow">Release log</span>
                <small>{counted(localReleases(p, data.releases).length, "release")}</small>
                <ArrowUpRight size={14} aria-hidden />
              </button>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

export function CompactCost({ usage, budget }: { usage: ProjectUsageData; budget?: number }) {
  const { sums, rows } = usage;
  const money = useMoney();
  if (!rows.length && budget === undefined) return null;
  const spend =
    sums.expenseCount > 0
      ? money(sums.expenses) + " spent"
      : sums.estimateCount > 0
        ? money(sums.estimate) + " estimated"
        : sums.valued > 0
          ? money(sums.equivalent) + " API equivalent"
          : budget !== undefined
            ? money(budget) + " budget"
            : "";
  return (
    <button type="button" className="st-link project-mobile-cost" onClick={() => jumpProject("effort")}>
      <span>
        AI
        {sums.tokenCount
          ? " · " + (sums.partialCount ? "≥ " : "") + compact(sums.tokens) + " tokens"
          : " usage"}
        {spend && (
          <span className={budget !== undefined && sums.expenses > budget ? "st-late" : undefined}>
            {" "}
            · {spend}
          </span>
        )}
      </span>
      <ArrowDown size={14} aria-hidden />
    </button>
  );
}
