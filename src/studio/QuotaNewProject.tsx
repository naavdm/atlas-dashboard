import { useState } from "react";
import { defaultProjectColor, projectLimit, projectSchema } from "@shared/projects";
import { blankProject, trackingSchema } from "@shared/tracking";
import { useStudio, type useTasks } from "./state";
import { ErrorLine, SaveForm } from "./ui";

// Save a normal local project. Selecting it and assigning a session are
// separate steps so a failed or cancelled link never rolls back the project.
export function QuotaNewProject({ tasks, revision, stale, created, cancel }: {
  tasks: ReturnType<typeof useTasks>;
  revision: number;
  stale: boolean;
  created: (name: string) => void;
  cancel: () => void;
}) {
  const { prefs } = useStudio();
  const [name, rename] = useState("");
  const title = name.trim();
  const projects = tasks.data.projects ?? [];
  const existing = projects.find((p) => p.name.toLowerCase() === title.toLowerCase());
  const warning = stale ? "Your workspace changed. Cancel and review the current projects."
    : existing?.archived ? "That project is archived. Restore it in Projects or choose another name."
    : existing ? "That project already exists. Go back to select it or choose another name."
    : projects.length >= projectLimit ? "Your project library is full. Manage it in Projects."
    : title && !projectSchema.shape.name.safeParse(title).success ? "Use a project name without control characters."
    : "";
  const ready = !!title && !warning && !tasks.query.isError;

  return (
    <SaveForm className="qa-editor" aria-label="New project" busy={tasks.busy}
      onSubmit={async (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!ready) return;
        const project = {
          ...blankProject(title, defaultProjectColor(title)),
          tracking: trackingSchema.parse({
            method: ["github", "agent"].includes(prefs.method) ? "auto" : prefs.method,
          }),
        };
        if (await tasks.save({ action: "saveProject", previous: null, project }, revision)) created(title);
      }}>
      <label>
        Project name
        <input autoFocus required maxLength={48} value={name} autoComplete="off"
          onChange={(e) => { rename(e.target.value); tasks.setError(""); }} />
      </label>
      <small>Save a local project now. You’ll confirm the session link next.</small>
      <ErrorLine error={tasks.busy ? "" : warning || tasks.error} />
      <div className="st-tools">
        <button type="submit" className="st-btn primary" disabled={!ready}>
          {tasks.busy ? "Creating…" : "Create project"}
        </button>
        <button type="button" className="st-link" onClick={cancel}>Cancel</button>
      </div>
    </SaveForm>
  );
}
