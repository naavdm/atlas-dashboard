import { Fragment, useRef, useState, type ReactNode } from "react";
import { counted } from "@shared/wording";
import { useStudio } from "../state";
import { setupNeeds } from "@shared/setup-needs";
import { AssistantTools, type ToolReview } from "./AssistantTools";
import { Check, ChevronDown, Eye, Layers, Link2, Pencil, Plus } from "lucide-react";
import { ManualLimit } from "../ManualLimit";
import { UsageEdit } from "../UsageEdit";
import { type SetupContent, type SetupPlan } from "@shared/setup-plan";
import { providers, type Connections } from "@shared/connections";
import { columns, visible, widgets, type Layout, type Widget } from "../../components/home/home-layout";
import { ConnectOptions, type OpenSource, toggleItem } from "./Questions";
import { mergeOptions, type Policy, type suggestedLayout } from "./suggestions";
import { Fold } from "../ui";
import type { Project } from "@shared/projects";
import { describeLink, type SetupProjectLink } from "@shared/setup-project";
type Destination = {
  projects: Project[];
  assign: (id: string) => void;
  projectId?: string;
  projectLink?: SetupProjectLink;
  canAssign: boolean;
  workReview?: ReactNode;
};

export type Skips = string[];

function UsageOptions() {
  const [edit, set] = useState<"allowance" | "usage">();
  const trigger = useRef<HTMLButtonElement>(null);
  const open = (button: HTMLButtonElement, mode: NonNullable<typeof edit>) => {
    trigger.current = button;
    button.focus({ preventScroll: true });
    set(mode);
  };
  const close = () => {
    set(undefined);
    // Saving a reading can grow the layout preview above the trigger.
    requestAnimationFrame(() => trigger.current?.scrollIntoView({ block: "nearest" }));
  };
  return (
    <section className="az-stack">
      <h3>AI Usage</h3>
      <small>
        You can add readings by hand. Saving here records them immediately, even if you leave setup.
      </small>
      <div className="st-tools">
        <button
          type="button"
          className="st-btn"
          aria-haspopup="dialog"
          onClick={(event) => open(event.currentTarget, "allowance")}
        >
          Manual allowance
        </button>
        <button
          type="button"
          className="st-btn"
          aria-haspopup="dialog"
          onClick={(event) => open(event.currentTarget, "usage")}
        >
          Log usage
        </button>
      </div>
      {edit === "allowance" && <ManualLimit draft={{}} close={close} saved={close} />}
      {edit === "usage" && <UsageEdit close={close} />}
    </section>
  );
}

export function accepted(c: SetupContent = {}, skip: Skips): SetupContent {
  const { project, tasks, goal, routine, automation } = c;
  const rows = tasks?.filter((_, i) => !skip.includes("task" + i));
  return {
    ...(project && !skip.includes("project") ? { project } : {}),
    ...(routine && !skip.includes("routine") ? { routine } : {}),
    ...(automation && !skip.includes("automation") ? { automation } : {}),
    ...(rows?.length ? { tasks: rows } : {}),
    ...(goal && !skip.includes("goal") ? { goal } : {}),
  };
}
function ContentReview({
  content,
  skip,
  change,
  projects,
  assign,
  projectId,
  projectLink,
  canAssign,
  workReview,
}: Destination & {
  content: SetupContent;
  skip: Skips;
  change: (v: Skips) => void;
}) {
  const { project, tasks, routine, goal, automation } = content;
  const { today } = useStudio();
  const chosen = projectId ? projects.find((p) => p.id === projectId)?.name : undefined;
  const projectName = project && !skip.includes("project") ? project.name : chosen;
  function label(key: string, title: string, detail: string) {
    return (
      <label className="az-item" key={key}>
        <input type="checkbox" checked={!skip.includes(key)} onChange={() => change(toggleItem(skip, key))} />
        <span>
          {title}
          <small>{detail}</small>
        </span>
      </label>
    );
  }
  return (
    <section className="az-stack">
      <h3>New local records</h3>
      <div className="az-inset">
        {project &&
          label(
            "project",
            project.name,
            "Project" +
              (project.target ? " · Target " + project.target : "") +
              (projectLink ? " · " + describeLink(projectLink) : ""),
          )}
        {project && !skip.includes("project") && (tasks || workReview) && projects.length > 0 && (
          <small>Uncheck this project to choose an existing one for these tasks.</small>
        )}
        {canAssign && (!!projects.length || projectId) && (
          <div className="az-stack">
            <label className="az-policy">
              Assign to
              <select value={projectId ?? ""} onChange={(e) => assign(e.target.value)}>
                <option value="">{tasks || workReview ? "Inbox" : "All projects"}</option>
                {projectId && !chosen && (
                  <option value={projectId} disabled>
                    Unavailable project
                  </option>
                )}
                {projects.map((p) => (
                  <option key={p.name} value={p.id ?? "legacy:" + p.name} disabled={!p.id}>
                    {p.name}
                    {!p.id ? " · Save project first" : ""}
                  </option>
                ))}
              </select>
            </label>
            {projectId && !chosen ? (
              <small className="st-warn" role="alert">
                This project was removed or archived. Choose another destination.
              </small>
            ) : (
              <small>Chosen in Atlas. Project names stay out of the setup prompt.</small>
            )}
          </div>
        )}
        {tasks?.map((t, i) => (
          <Fragment key={i}>
            {label(
              "task" + i,
              t.title,
              [
                projectName ?? (projectId ? "No project selected" : "Inbox"),
                t.today ? "My Day" : t.planned ? "Planned " + t.planned : "Unplanned",
                t.due && "Due " + t.due,
                t.due && (t.today ? today : (t.planned ?? "")) > t.due && "Planned after deadline",
                t.minutes && t.minutes + " min estimated",
                (t.priority ?? "normal") + " priority",
              ]
                .filter(Boolean)
                .join(" · "),
            )}
            {t.checklist && (
              <Fold title={counted(t.checklist.length, "subtask") + " for " + t.title}>
                <ol className="az-task-list">
                  {t.checklist.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ol>
              </Fold>
            )}
          </Fragment>
        ))}
        {workReview}
        {routine &&
          label(
            "routine",
            routine.title,
            "Routine · " + routine.days + (routine.time ? " · " + routine.time : ""),
          )}
        {goal &&
          label(
            "goal",
            goal.title,
            "Goal · " +
              goal.target +
              " " +
              {
                project: "% of new project",
                tasks: "linked tasks",
                routine: "routine check-ins",
                focus:
                  "logged minutes" +
                  (projectName ? " · " + projectName : projectId ? " · Choose a project" : " · All projects"),
                manual: "manual units",
              }[goal.source] +
              (goal.due ? " · Due " + goal.due : ""),
          )}
        {automation &&
          label(
            "automation",
            automation.title,
            "Paused run tracker · " + automation.schedule + " · No job will run",
          )}
      </div>
      <small>
        Atlas creates a local recovery point before adding records. Use Settings → Backups to restore it.
      </small>
    </section>
  );
}

export function ReviewPlan({
  plan,
  review,
  policy,
  choose,
  exclude,
  hide,
  preview,
  result,
  skip,
  change,
  data,
  connect,
  quota,
  target,
  editRecords,
  pending,
  keep,
  remember,
  projects,
  assign,
  projectId,
  projectLink,
  canAssign,
  workReview,
  pickWork,
}: Destination & {
  pickWork?: () => void;
  plan: SetupPlan;
  review?: ToolReview;
  editRecords: () => void;
  pending: number;
  keep: boolean;
  remember: (value: boolean) => void;
  policy: Policy;
  choose: (v: Policy) => void;
  exclude: Widget[];
  hide: (v: Widget[]) => void;
  preview: () => void;
  result: ReturnType<typeof suggestedLayout>;
  skip: Skips;
  change: (v: Skips) => void;
  data?: Connections;
  connect: (row: OpenSource) => void;
  quota: (v: "codex" | "claude") => void;
  target: string;
}) {
  const { layout, held, recommended, newOnes } = result;
  const usage = (plan.aims.includes("usage") ||
    plan.widgets?.some((w) => ["usage", "budget", "quota"].includes(w.id))) && <UsageOptions />;
  const usageFirst = plan.aims.length === 1 && !plan.create;
  const withheld = held.filter((id) => layout.hidden.includes(id));
  const allHeld = !!withheld.length && plan.widgets?.length === withheld.length;
  const toolHeading = useRef<HTMLHeadingElement>(null);
  const toolCount = review?.choice?.selected.length ?? review?.proposal.tools?.length ?? 0;
  const jumpLabel =
    plan.tracking === "manual"
      ? "By hand" + (toolCount ? " · " + counted(toolCount, "tool") + " left out" : " · Review tools")
      : "Review tools" + (toolCount ? " · " + toolCount + " selected" : "");
  return (
    <div className="az-groups">
      <section>
        <div className="az-between">
          <h3>{target}</h3>
          <div className="st-tools">
            {review && (
              <button
                type="button"
                className="st-link"
                onClick={() => {
                  toolHeading.current?.focus({ preventScroll: true });
                  toolHeading.current?.scrollIntoView({ block: "start" });
                }}
              >
                <ChevronDown size={16} /> {jumpLabel}
              </button>
            )}
            <button type="button" className="st-link" onClick={preview} aria-haspopup="dialog">
              <Eye size={16} /> Live preview
            </button>
          </div>
        </div>
        {usageFirst && usage}
        {(plan.create && Object.keys(plan.create).length > 0) || workReview ? (
          <>
            <ContentReview
              content={plan.create ?? {}}
              workReview={workReview}
              skip={skip}
              change={change}
              {...{ projects, assign, projectId, projectLink, canAssign }}
            />
            <button type="button" className="st-link" aria-haspopup="dialog" onClick={editRecords}>
              <Pencil size={15} /> Edit records
            </button>
          </>
        ) : (
          <button type="button" className="az-plan" aria-haspopup="dialog" onClick={editRecords}>
            <Plus size={19} />
            <span>
              <strong>Add a project and tasks</strong>
              <small>Optional · Plan today, add a routine or goal.</small>
            </span>
          </button>
        )}
        {pickWork && (
          <button type="button" className="st-link" aria-haspopup="dialog" onClick={pickWork}>
            <Link2 size={15} /> From tools
          </button>
        )}
      </section>
      <section>
        <label className="az-policy">
          Layout change
          <select value={policy} onChange={(e) => choose(e.target.value as Policy)}>
            {(Object.keys(mergeOptions) as Policy[]).map((k) => (
              <option key={k} value={k}>
                {mergeOptions[k]}
                {k === "append" ? " · " + newOnes.length + " new" : ""}
              </option>
            ))}
          </select>
        </label>
        <LayoutMap layout={layout} />
        {policy !== "keep" && (
          <Fold title="Adjust suggested widgets">
            <div className="az-chips">
              {recommended.map((id) => (
                <button
                  type="button"
                  key={id}
                  disabled={
                    (policy === "append" && !newOnes.includes(id) && !exclude.includes(id)) ||
                    (!exclude.includes(id) &&
                      recommended.length === exclude.filter((x) => recommended.includes(x)).length + 1 &&
                      policy === "suggest")
                  }
                  aria-pressed={!exclude.includes(id)}
                  className="az-chip"
                  onClick={() => hide(toggleItem(exclude, id))}
                >
                  {!exclude.includes(id) && <Check size={14} />}
                  {widgets[id]}
                </button>
              ))}
            </div>
          </Fold>
        )}
        {policy !== "keep" && allHeld && (
          <small role="status">
            None of the requested widgets are ready. Atlas has suggested an alternative layout.
          </small>
        )}
        {policy !== "keep" && withheld.length > 0 && (
          <Fold title={"Why some widgets were left out · " + withheld.length}>
            {withheld.map((id) => (
              <small key={id}>
                <strong>{widgets[id]}</strong> · {setupNeeds[id]}
              </small>
            ))}
          </Fold>
        )}
        {policy !== "keep" && recommended.includes("budget") && !exclude.includes("budget") && (
          <small>The budget shows only matching monthly costs. Usage alone doesn’t confirm charges.</small>
        )}
        {policy === "suggest" && (
          <small>This replaces the arrangement shown on this profile. You can undo it after saving.</small>
        )}
      </section>
      {!usageFirst && usage}
      {(review || !!plan.tools?.length) && (
        <section>
          <h3 ref={toolHeading} tabIndex={-1}>
            Connections
          </h3>
          {review ? (
            <AssistantTools {...{ review, data, connect, quota }} />
          ) : (
            !data ? (
              <p>Finish connecting {plan.tools?.map(source=>providers[source]).join(", ")} later. Atlas can’t check them right now. You can still save a local Home.</p>
            ) : (
              <>
                <p>Unconnected tools stay off. You can finish linking them later in Integrations.</p>
                {plan.tools?.map((source) => (
                  <ConnectOptions key={source} {...{ source, data, connect, quota }} />
                ))}
              </>
            )
          )}
          {pending > 0 && (
            <label className="st-check">
              <input type="checkbox" checked={keep} onChange={(e) => remember(e.target.checked)} />
              Remember unconnected tools in Integrations on this device
            </label>
          )}
        </section>
      )}
      {!review && !plan.tools?.length && (
        <small>Use local tools first. Nothing will connect automatically.</small>
      )}
    </div>
  );
}

export function LayoutMap({ layout }: { layout: Layout }) {
  return (
    <div className="az-map" aria-label="Dashboard arrangement" role="group">
      {columns.map((col) => {
        const rows = visible(layout, col);
        return (
          rows.length > 0 && (
            <div key={col} aria-label={col + " column"} role="group">
              {rows.map((id) => (
                <span key={id} data-size={layout.sizes[id]}>
                  <Layers size={13} aria-hidden />
                  {widgets[id]}
                </span>
              ))}
            </div>
          )
        );
      })}
    </div>
  );
}
