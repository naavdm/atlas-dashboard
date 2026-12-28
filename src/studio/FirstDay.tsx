import { CalendarDays, Circle, Folder, ListChecks } from "lucide-react";
import { counted } from "@shared/wording";
import { blankDraft } from "./setup/suggestions";
import { savePlan } from "./setup/saved-plan";
import { duration } from "./PlanReview";
import { credentialText } from "@shared/credential-text";

type Entry = { id: string; title: string; estimate: string; planned: boolean };
export function saveFirstDraft(workspace: string, project: string, tasks: Entry[], date: string) {
  if (tasks.some((t) => !t.title.trim() && t.estimate)) return "Add a title for each estimate first.";
  const rows = tasks.filter((t) => t.title.trim());
  if (!project && !rows.length) return "Add a task or project first.";
  if ([project, ...rows.map((t) => t.title)].some(credentialText))
    return "Remove sign-in details before saving a draft.";
  const draft = blankDraft(window.innerWidth < 900);
  draft.aims = project ? ["build", "plan"] : ["plan"];
  return savePlan(
    workspace,
    undefined,
    draft,
    {
      project: project ? { name: project } : undefined,
      tasks: rows.length
        ? rows.map((t) => ({
            title: t.title.trim(),
            planned: t.planned ? date : undefined,
            minutes: t.estimate ? Number(t.estimate) : undefined,
          }))
        : undefined,
    },
    [],
    undefined,
    undefined,
    true,
  );
}

// The preview never writes anything or queries a reader. The standard
// Plan my day command remains the only submit path for the first day.
export function FirstDay({ project, tasks, minutes }: { project: string; tasks: Entry[]; minutes: number }) {
  const day = tasks.filter((t) => t.planned);
  return (
    <section className="dp-first-summary" aria-label="Home preview">
      <h3>
        <ListChecks size={18} /> My Day <small>Preview</small>
      </h3>
      <div className="dp-first-count" role="status">
        {counted(day.length, "task")}
        {!!minutes && <span>{duration(minutes)} estimated</span>}
      </div>
      {day.length ? (
        <ul>
          {day.map((t) => (
            <li key={t.id}>
              <Circle size={14} />
              <span>{t.title.trim()}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p>{tasks.length ? "Your tasks are in Open for later." : "Add your next step to see it here."}</p>
      )}
      <div className="dp-first-notes">
        {tasks.length > day.length && <span>{counted(tasks.length - day.length, "task")} for later</span>}
        <span>
          <Folder size={16} />{" "}
          {project ? (
            <span>
              Track progress in <b>{project}</b>
            </span>
          ) : (
            "Add an optional project to track progress."
          )}
        </span>
        <span>
          <CalendarDays size={16} /> Tasks planned for today also appear on Calendar.
        </span>
      </div>
    </section>
  );
}
