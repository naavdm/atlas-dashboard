import { copyTracker } from "./tracker-import";
import type { ImportEdit } from "./shared/tracker-copy";
import { applyMilestoneChoice, retainedWork, syncMilestones, validMilestoneLinks } from "./shared/milestones";
import { checkInTask, previewCheckIn, recordCheckIn } from "./shared/project-checkin";
import { finishedProject, progress, trackingSchema } from "./shared/tracking";
import { currentStanding, equivalent, requestedStanding, type FocusEdit } from "./shared/project-focus";
import { dailyPicks, inMyDay, nextDay, futureReservation } from "./lib/task-list";
import { createHash, randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { writeJson } from "./files";
import { z } from "zod";
import { connectedMilestones, matchesMilestone, milestoneKey, reportRecency } from "./shared/tracking";
import { addHistory, captureProgressBefore } from "./project-history";
import { gitlabPin, gitlabRepository, verifiedGitlab } from "./shared/gitlab";
import {
  defaultProjectColor,
  projectLimit,
  validDependencies,
  projectRepositories,
  type ProjectCommand,
} from "./shared/projects";
import type { Connections } from "./shared/connections";
import { proofFor, canFollow, connectionKey, reflects, releaseFields, relinkCandidate } from "./shared/task-link";
import { taskMeta, todosSchema, todoLimit, type DayPlanCommand, type BookForecastCommand, type Todo, type TodoCommand, type Todos } from "./shared/todos";
import { copiedWork, pinCopiedTodoist, reviewedWork, workChoices } from "./shared/day-sources";
import { nextOccurrence } from "./shared/recurrence";
import { captureRelease, releaseKey, releaseLimit } from "./shared/project-releases";
import { localDate } from "./lib/atlas-home";

export const storeSchema = todosSchema
  .extend({
    version: z.literal(1),
    trackerCopies: z.array(z.strictObject({project:z.uuid(),source:z.string().regex(/^[a-f0-9]{64}$/)})).max(projectLimit).optional(),
    audit: z
      .array(
        z
          .object({
            requestId: z.string().uuid(),
            hash: z.string(),
            actor: z.enum(["owner", "github", "integration"]),
            action: z.enum([
              "create",
              "edit",
              "complete",
              "remove",
              "saveProject",
              "copyTracker",
              "removeProject",
              "milestoneWork",
              "checkIn",
              "clearCheckIns",
              "logRelease",
              "editRelease",
              "removeRelease",
              "batch",
              "planDay",
              "bookForecast",
              "undoForecast",
              "topThree",
              "setup",
              "collect",
              "transfer",
              "github",
              "gitlab",
              "follow",
              "propose",
              "review",
            ]),
            id: z.string().uuid().nullable(),
            at: z.string().datetime(),
          })
          .strict(),
      )
      .max(500),
  })
  .strict()
  .refine(validMilestoneLinks);

export class TodoError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function prunePicks(state: Todos) {
  if (!state.topThree) return;
  state.topThree.ids = dailyPicks(state, state.topThree.day);
  if (!state.topThree.ids.length) delete state.topThree;
}

// Capture the post-save list in the same revision as the plan, after all
// picks, new IDs, imports and schedule checks have succeeded.
function captureDay(state: Todos, cmd: DayPlanCommand, at: string) {
  if (!cmd.originalZone) return;
  const today = localDate(Date.parse(at), cmd.originalZone);
  if (cmd.day !== today && cmd.day !== nextDay(today))
    throw new TodoError(409, "The day changed. Reopen Plan my day.");
  const existing = state.originalDays ?? [];
  const original = existing.some(d => d.day === cmd.day);
  const empty = !cmd.tasks.length && !cmd.fromTools && !cmd.selected.length && !cmd.schedule;
  if (original && empty) throw new TodoError(409, "The original plan is already saved.");
  if (original) return;
  const tasks = state.items.filter(t => inMyDay(t, cmd.day)).map(t => ({
    id: t.id, minutes: t.meta?.minutes ?? 0, reserved: futureReservation(t, cmd.day),
  }));
  if (!tasks.length) {
    if (empty) throw new TodoError(409, "Add at least one task to My Day first.");
    return;
  }
  // 31 calendar days including today, plus tomorrow. Only prune this
  // optional comparison history, never tasks or time records.
  const oldest = new Date(Date.parse(today) - 30 * 86400000).toISOString().slice(0, 10);
  state.originalDays = [{ day: cmd.day, savedAt: at, tasks }, ...existing.filter(d => d.day >= oldest)].slice(0, 32);
}

function response(state: Todos) {
  const data = todosSchema.parse(state);
  for (const project of data.projects ?? []) {
    const repositories = projectRepositories(project);
    if (repositories.length) {
      project.repoKeys = repositories.map((remote) => createHash("sha256").update(remote).digest("hex"));
    } else delete project.repoKeys;
  }
  return data;
}
export class HomeTodos {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly file: string,
    private readonly connections: () => Promise<Connections>,
    private readonly checkDay?: (cmd: DayPlanCommand | BookForecastCommand, tasks: Todos) => Promise<void>,
  ) {}
  // Serialized by WorkspaceRecords with all task, project and planner writes.
  async refreshSource(id: string) {
    // A newer refresh or a disconnect can finish before this queued write.
    // Always use the current authorized snapshot, never a caller's response.
    const { sources } = await this.connections();
    const source = sources.find((s) => s.config.id === id);
    const data = source?.config.enabled && !source.error && source.auth !== "needed" ? source.data : null;
    if (source && source.config.source !== "gitlab" && !data) return false;
    const state = await this.read();
    const before = captureProgressBefore(state);
    const milestones = source?.config.source === "github" || source?.config.source === "gitlab"
      ? data?.milestones ?? [] : [];
    const snapshots = milestones.length ? connectedMilestones(sources) : null;
    const byKey = new Map(
      source && data
        ? data.items.filter((t) => canFollow(source, t)).map((t) => [connectionKey(source, t), t])
        : [],
    );
    const edited: string[] = [];
    for (const task of state.items) {
      if (
        !task.external ||
        task.follow?.sourceId !== id ||
        task.completedAt ||
        task.external.kind !== source?.config.source
      )
        continue;
      const item = byKey.get(task.external.key);
      if (!item) continue;
      let modified = false;
      for (const field of task.follow.fields) {
        if (reflects(task, item, field)) continue;
        if (field === "title") task.title = item.title;
        else if (field === "priority" && item.priority)
          task.meta = taskMeta.parse({ ...task.meta, priority: item.priority });
        else if (field === "dueDate" && !task.repeat && item.due) task.dueDate = item.due;
        else if (field === "time" && !task.repeat && item.time && item.due)
          task.meta = taskMeta.parse({ ...task.meta, time: item.time });
        else continue;
        modified = true;
      }
      if (modified) edited.push(task.id);
    }
    let changed = false;
    let lab = false;
    for (const p of state.projects ?? []) {
      const prev = p.tracking?.github;
      if (!prev || !p.tracking) continue;
      if (prev.gitlab ? prev.gitlab.reader !== id :
        source?.config.source !== "github" || prev.repository.toLowerCase() !== source.config.target.toLowerCase())
        continue;
      const latest = snapshots?.get(milestoneKey(prev));
      // Keep the last reviewed GitLab counts for reference, but stop using
      // them if access, identity, filter or pagination changed.
      if (prev.gitlab && (!latest || !matchesMilestone(p, prev))) {
        if (!prev.gitlab.paused) {
          p.tracking.github = { ...prev, gitlab: { ...prev.gitlab, paused: true } };
          changed = lab = true;
        }
        continue;
      }
      if (
        !latest ||
        Date.parse(latest.recorded) <= Date.parse(prev.recorded) ||
        (!prev.gitlab?.paused && latest.closed === prev.closed && latest.open === prev.open && latest.title === prev.title)
      )
        continue;
      p.tracking.github = latest;
      lab ||= !!prev.gitlab;
      changed = true;
    }
    if (!changed && !edited.length) return false;
    const at = new Date().toISOString();
    prunePicks(state);
    addHistory(state, at, before);
    state.revision++;
    if (changed)
      state.audit.push({
        actor: lab ? "integration" : "github",
        requestId: randomUUID(),
        id: null,
        action: lab ? "gitlab" : "github",
        at,
        hash: createHash("sha256").update(JSON.stringify(milestones)).digest("hex"),
      });
    for (const id of edited.slice(-500))
      state.audit.push({
        actor: "integration",
        requestId: randomUUID(),
        id,
        action: "follow",
        at,
        hash: createHash("sha256")
          .update(source!.config.id + id + at)
          .digest("hex"),
      });
    state.audit = state.audit.slice(-500);
    await writeJson(this.file, storeSchema.parse(state), 40_000_000);
    return true;
  }

  async read(): Promise<z.infer<typeof storeSchema>> {
    try {
      if ((await stat(this.file)).size > 40_000_000) throw Error();
      return storeSchema.parse(JSON.parse(await readFile(this.file, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        return { version: 1, revision: 0, items: [], audit: [] };
      throw new TodoError(503, "Unable to read projects and to-dos. No changes were made.");
    }
  }

  async log() {
    const state = await this.read();
    const names = new Map(state.items.map((t) => [t.id, t.title]));
    const actions = {
      create: "Created task",
      edit: "Updated task",
      complete: "Changed completion",
      remove: "Removed task",
      batch: "Updated tasks",
      planDay: "Saved day plan",
      bookForecast: "Scheduled project work",
      undoForecast: "Undid project schedule",
      topThree: "Updated daily priorities",
      setup:"Applied reviewed setup",
      collect: "Copied connected tasks",
      transfer: "Imported task file",
      follow: "Updated linked task",
      github: "Updated milestone counts",
      gitlab: "Checked GitLab milestone evidence",
      saveProject: "Saved project",
      copyTracker: "Imported original Atlas projects",
      removeProject: "Removed project",
      milestoneWork: "Updated milestone tracking",
      checkIn: "Saved project check-in",
      clearCheckIns: "Cleared project check-ins",
      logRelease: "Recorded release",
      editRelease: "Edited release log",
      removeRelease: "Removed release entry",
      propose: "Added agent report",
      review: "Reviewed agent report",
    };
    return state.audit.map((e) => ({
      area: ["copyTracker", "saveProject", "removeProject", "milestoneWork", "checkIn", "clearCheckIns", "propose", "review", "github","logRelease","editRelease","removeRelease"].includes(e.action)
        ? "projects"
        : "tasks",
      action: actions[e.action],
      at: Date.parse(e.at),
      target: e.id ? names.get(e.id) : undefined,
      ref: e.id && names.has(e.id) ? e.id : undefined,
    }));
  }
  async get(): Promise<Todos> {
    return response(await this.read());
  }

  // Only the private owner review path creates these commands. A later check
  // needs the original request receipt, even if a separate edit looks identical.
  async focusRecorded(cmd: FocusEdit) {
    const hash = createHash("sha256").update(JSON.stringify(cmd)).digest("hex");
    return (await this.read()).audit.some((a) =>
      a.requestId === cmd.requestId && a.actor === "owner" && a.action === "saveProject" && a.hash === hash);
  }

  command(
    cmd: TodoCommand | ProjectCommand | FocusEdit | ImportEdit,
    commit?: (next: z.infer<typeof storeSchema>) => Promise<void>,
  ): Promise<Todos> {
    // The launcher locks the workspace. Serialize concurrent tab writes here.
    const run = this.queue.then(async () => {
      const state = await this.read();
      const hash = createHash("sha256").update(JSON.stringify(cmd)).digest("hex");
      const prior = state.audit.find((row) => row.requestId === cmd.requestId);
      if (prior) {
        if (prior.hash !== hash) throw new TodoError(409, "That request ID has already been used.");
        return response(state);
      }
      if (cmd.expectedRevision !== state.revision)
        throw new TodoError(
          409,
          "Projects or tasks changed in another window. Check the latest list and try again.",
        );
      const at = new Date().toISOString();
      const before = captureProgressBefore(state);
      const task = "id" in cmd ? state.items.find((t) => t.id === cmd.id) : undefined;
      let snapshot: Connections | undefined;
      // Pin the original provider identity only at copy time. Old or manual
      // tasks never silently acquire permission to launch a provider link.
      const pinTodoist = async (row: Todo) => {
        if (row.external?.kind !== "todoist" || row.repeat) return;
        snapshot ??= await this.connections();
        pinCopiedTodoist(row, snapshot);
      };
      const verifySelection = async (row: Todo, previous?: Todo["follow"]) => {
        const link = row.follow;
        if (!link) return;
        if (!row.external || (row.repeat && link.fields.includes("dueDate")))
          throw new TodoError(400, "Repeating dates stay local. Check the linked fields.");
        const added = link.fields.filter(
          (f) => link.sourceId !== previous?.sourceId || !previous.fields.includes(f),
        );
        if (!added.length) return;
        snapshot ??= await this.connections();
        const source = snapshot.sources.find(
          (s) => s.config.id === link.sourceId && s.config.source === row.external!.kind,
        );
        const item = source?.data?.items.find((i) => connectionKey(source, i) === row.external!.key);
        if (
          !source ||
          !item ||
          !canFollow(source, item) ||
          added.some((field) => !reflects(row, item, field))
        )
          throw new TodoError(
            409,
            "Refresh this connection and review the current source values before linking.",
          );
      };
      const canonical = (name: string) =>
        state.projects?.find((p) => p.name.toLowerCase() === name.toLowerCase())?.name ??
        state.items.find((t) => t.project.toLowerCase() === name.toLowerCase())?.project;
      if (cmd.action === "copyTracker") {
        copyTracker(state,cmd.copy,at);
      } else if (cmd.action === "setProjectFocus") {
        // Do not round-trip the project form, refresh repository counts, or
        // change unrelated task fields when only priority or stage was approved.
        const project = state.projects?.find(p => p.id === cmd.projectId && p.name === cmd.projectName);
        if (!project?.id || project.archived || finishedProject(project, progress(project,
            state.items.filter(t => t.project === project.name), state.reports?.filter(r => r.project === project.name) ?? []).value))
          throw new TodoError(409, "Review this project in Projects before changing its focus.");
        const prior = currentStanding(project);
        const target = requestedStanding(prior, cmd.choice);
        if (!target || equivalent(prior, target)) throw new TodoError(409, "Review the current project focus.");
        if (target.priority !== prior.priority) project.priority = target.priority;
        if (target.stage !== prior.stage)
          project.tracking = trackingSchema.parse({ ...project.tracking, status: target.stage });
      } else if (cmd.action === "milestoneWork") {
        const project = state.projects?.find(p => p.name === cmd.projectName);
        if (!project || project.id !== cmd.projectId)
          throw new TodoError(409, "The project changed. Reopen this milestone.");
        const next = applyMilestoneChoice(project, state.items, cmd.choice);
        if (!next)
          throw new TodoError(409, "Review the milestone and choose available tasks from this project. Finish all linked tasks before signing off.");
        project.id ??= randomUUID();
        project.milestones = next.milestones;
      } else if (cmd.action === "checkIn" || cmd.action === "clearCheckIns") {
        const project = state.projects?.find(p => p.name === cmd.projectName);
        if (!project || project.id !== cmd.projectId)
          throw new TodoError(409, "The project changed. Reopen its check-in.");
        if (cmd.action === "clearCheckIns") {
          if (!project.id) throw new TodoError(404, "This project has no check-ins.");
          state.checkIns = state.checkIns?.filter(r => r.projectId !== project.id);
        } else {
          if (project.archived) throw new TodoError(409, "Restore this project before checking in.");
          const { entry } = cmd;
          const tasks = state.items.filter(t => t.project === project.name);
          const reports = state.reports ?? [];
          const decision = entry.decision;
          if (decision && !reports.some(r => r.id === decision.reportId && r.project === project.name && r.state === "pending"))
            throw new TodoError(409, "This project no longer has that pending report.");
          if (entry.manual !== undefined && !progress(project, tasks, reports).parts.some(v => v.source === "manual"))
            throw new TodoError(400, "The tracking method does not include manual progress.");
          if (entry.createTask && state.items.length >= todoLimit)
            throw new TodoError(409, "Tasks is full. Save your next step without creating a task.");
          const preview = previewCheckIn(project, tasks, reports, entry, at);
          if (preview.result.value !== cmd.expectedProgress)
            throw new TodoError(409, "Progress changed. Review the current calculation again.");
          project.id ??= randomUUID();
          project.tracking = preview.tracking;
          if (decision) state.reports = preview.proposed;
          const taskId = entry.createTask ? randomUUID() : undefined;
          if (taskId) state.items.unshift(checkInTask(entry.next, project.name, taskId, at));
          recordCheckIn({ ...project, id: project.id }, state, entry, at, randomUUID(), taskId);
        }
      } else if (cmd.action === "logRelease" || cmd.action === "editRelease" || cmd.action === "removeRelease") {
        const project=state.projects?.find(p=>p.name===cmd.projectName);
        if (!project || project.id!==cmd.projectId)
          throw new TodoError(409,"The project has changed. Reopen its release log.");
        const entries=state.releases??=[];
        const saved=cmd.action==="logRelease" ? undefined : entries.find(r=>r.id===cmd.releaseId&&r.projectId===project.id);
        if(cmd.action!=="logRelease"&&!saved)
          throw new TodoError(404,"This entry is no longer in the release log.");
        if(cmd.action==="removeRelease") {
          state.releases=entries.filter(r=>r!==saved);
        } else {
          if(cmd.entry.day>localDate(Date.parse(at),cmd.timeZone))
            throw new TodoError(400,"Use a release date of today or earlier. Set future targets in Edit project.");
          if(entries.some(r=>r.projectId===project.id&&r!==saved&&releaseKey(r.title)===releaseKey(cmd.entry.title)))
            throw new TodoError(409,"This version is already in the release log. Edit its entry or choose a different name.");
          if(saved) Object.assign(saved,cmd.entry);
          else {
            if(entries.length>=releaseLimit)throw new TodoError(409,"Release log full. Export and remove an older entry first.");
            project.id??=randomUUID();
            entries.unshift({...cmd.entry,id:randomUUID(),projectId:project.id,
              recorded:captureRelease(project,state.items,state.reports,at)});
          }
        }
      } else if (cmd.action === "bookForecast") {
        if (!this.checkDay) throw new TodoError(409, "Calendar checks are unavailable.");
        await this.checkDay(cmd, state);
        const slots = new Map<string, BookForecastCommand["blocks"][number]["block"][]>();
        for (const { id, block } of cmd.blocks) {
          const list = slots.get(id) ?? [];
          list.push(block);
          slots.set(id, list);
        }
        for (const row of state.items) {
          const list = slots.get(row.id);
          if (!list) continue;
          if (row.meta?.block || row.completedAt || row.project !== cmd.project)
            throw new TodoError(409, "A task changed. Check its time blocks before scheduling.");
          const [block, ...more] = list.sort((a,b) => a.day.localeCompare(b.day) || a.from.localeCompare(b.from));
          row.meta = taskMeta.parse({ ...row.meta, block });
          row.booking = { plan: cmd.requestId, at, more };
          slots.delete(row.id);
        }
        if (slots.size) throw new TodoError(409, "Some tasks are no longer available.");
      } else if (cmd.action === "undoForecast") {
        let undone = false;
        for (const row of state.items) {
          if (row.project !== cmd.project || row.booking?.plan !== cmd.plan || row.completedAt || !row.meta) continue;
          delete row.booking;
          delete row.meta.block;
          undone = true;
        }
        if (!undone) throw new TodoError(409, "No unchanged open reservations remain in this plan.");
      } else if (cmd.action === "topThree") {
        if (cmd.day !== localDate(Date.parse(at), cmd.timeZone))
          throw new TodoError(409, "The day changed. Reopen Today’s Top 3.");
        const eligible = new Set(state.items.filter((t) => inMyDay(t, cmd.day)).map((t) => t.id));
        if (cmd.ids.some((id) => !eligible.has(id)))
          throw new TodoError(409, "Choose open tasks from My Day.");
        if (cmd.ids.length) state.topThree = { day: cmd.day, ids: cmd.ids };
        else delete state.topThree;
      } else if (cmd.action === "planDay") {
        // One revision and one durable write for the project, new tasks and existing picks.
        // Generate IDs only after the request replay and revision checks above.
        if (state.items.length + cmd.tasks.length + (cmd.fromTools?.length ?? 0) > todoLimit)
          throw new TodoError(409, "Remove old tasks before adding more.");
        const existing = canonical(cmd.project);
        if (cmd.projectId && !state.projects?.some((p) => p.id === cmd.projectId && p.name === cmd.project))
          throw new TodoError(409, "The selected project changed. Choose a project again.");
        if (cmd.fromTools) {
          snapshot = await this.connections();
          const { options } = workChoices(snapshot, state.items);
          const used = new Set([...state.items.map((row) => row.id), ...cmd.selected]);
          const copies: Todo[] = [];
          for (const pick of cmd.fromTools) {
            const item = reviewedWork(options, pick);
            if (!item || used.has(pick.id))
              throw new TodoError(409, "Connected tasks changed. Review your selection under From tools and try again.");
            used.add(pick.id);
            const copy = copiedWork(item, pick.id, cmd.day, existing ?? cmd.project, at);
            await pinTodoist(copy);
            copies.push(copy);
          }
          // Validate calendar blocks for these pending rows exactly as for
          // open local tasks. Nothing is written until the whole plan passes.
          state.items.unshift(...copies);
        }
        if (cmd.schedule) {
          if (!this.checkDay) throw new TodoError(409, "Calendar checks are unavailable. Save without blocks.");
          await this.checkDay(cmd, state);
        }
        if (cmd.createProject) {
          if (existing) throw new TodoError(409, "That project exists. Choose it from the list.");
          const projects = (state.projects ??= []);
          if (projects.length >= projectLimit) throw new TodoError(409, "The project library is full.");
          projects.unshift({
            id: randomUUID(),
            name: cmd.project,
            target: cmd.target,
            color: defaultProjectColor(cmd.project),
            cover: null,
            repository: "",
            release: "",
            milestones: [],
            links: [],
          });
        } else if (cmd.project && !existing) {
          throw new TodoError(409, "Choose an existing project or create a new one.");
        }
        const selected = new Set(cmd.selected);
        const approved = new Map(cmd.schedule?.rows.map((r) => [r.id, r.block]));
        for (const row of state.items) {
          if (row.completedAt) continue;
          const planned = selected.delete(row.id);
          const block = approved.get(row.id);
          if (block) delete row.booking;
          if (planned || block)
            row.meta = taskMeta.parse({
              ...row.meta,
              ...(planned && { planned: cmd.day }),
              ...(block && { block }),
            });
        }
        if (selected.size) throw new TodoError(409, "An open task is no longer available. Review your plan.");
        state.items.unshift(
          ...cmd.tasks.map((entry) => ({
            id: randomUUID(),
            title: entry.title,
            dueDate: entry.dueDate,
            project: existing ?? cmd.project,
            createdAt: at,
            completedAt: null,
            meta: taskMeta.parse({
              priority: cmd.priority,
              planned: entry.planned ? cmd.day : null,
              minutes: entry.minutes,
              block: entry.block,
            }),
          })),
        );
        captureDay(state, cmd, at);
      } else if (cmd.action === "propose") {
        const { report } = cmd;
        if (!state.projects?.some((p) => p.name === report.project))
          throw new TodoError(404, "Save this project before importing reports.");
        if (Date.parse(report.observedAt) > Date.now() + 5 * 60000)
          throw new TodoError(400, "Check the timestamp on this report.");
        const reports = (state.reports ??= []);
        if (
          reports.some(
            (r) =>
              r.project === report.project &&
              Date.parse(r.observedAt) === Date.parse(report.observedAt) &&
              r.agent === report.agent,
          )
        )
          throw new TodoError(409, "This report is already in your inbox or history.");
        if (reports.length === 500) {
          const oldest = [...reports]
            .reverse()
            .findIndex(
              (r) =>
                r.state === "rejected" ||
                (r.state === "accepted" &&
                  reports.some(
                    (other) =>
                      other.project === r.project &&
                      other.state === "accepted" &&
                      reportRecency(other, r) > 0,
                  )),
            );
          if (oldest < 0) throw new TodoError(409, "Review your pending reports first.");
          reports.splice(reports.length - 1 - oldest, 1);
        }
        reports.unshift({ ...report, id: randomUUID(), state: "pending", approved: null, reviewedAt: null });
      } else if (cmd.action === "review") {
        const report = state.reports?.find((r) => r.id === cmd.reportId);
        if (!report || report.state !== "pending")
          throw new TodoError(409, "This proposal is no longer pending.");
        report.state = cmd.approved === null ? "rejected" : "accepted";
        report.approved = cmd.approved;
        report.reviewedAt = at;
      } else if (cmd.action === "transfer") {
        if (state.items.length + cmd.items.length > todoLimit)
          throw new TodoError(409, "Choose fewer rows or make room in Tasks first.");
        const ids = new Set(state.items.map((t) => t.id)),
          names = new Map<string, string>();
        for (const t of [...(state.projects ?? []).map((p) => p.name), ...state.items.map((i) => i.project)])
          if (!names.has(t.toLowerCase())) names.set(t.toLowerCase(), t);
        const cutoff = Date.now() + 60000;
        const added = cmd.items.map((item) => {
          if (ids.has(item.id))
            throw new TodoError(409, "This file has a task ID already in use. Preview the file again.");
          if (
            Date.parse(item.createdAt) > cutoff ||
            (item.completedAt && Date.parse(item.completedAt) > cutoff)
          )
            throw new TodoError(400, "An imported task contains a future activity date.");
          const key = item.project.toLowerCase();
          if (!names.has(key)) names.set(key, item.project);
          ids.add(item.id);
          return { ...item, project: names.get(key)!, meta: taskMeta.parse(item.meta) };
        });
        state.items.unshift(...added);
      } else if (cmd.action === "collect") {
        if (state.items.length + cmd.items.length > todoLimit)
          throw new TodoError(409, "Choose fewer tasks or make space in the task list first.");
        const external = new Set(state.items.map((t) => t.external?.key).filter(Boolean));
        const ids = new Set(state.items.map((t) => t.id));
        const copied = [];
        for (const entry of cmd.items) {
          if (ids.has(entry.id) || external.has(entry.external.key))
            throw new TodoError(409, "An item was already copied. Refresh the selection and retry.");
          external.add(entry.external.key);
          ids.add(entry.id);
          const { priority, description, tags, time, minutes, ...rest } = entry;
          copied.push({
            ...rest,
            project: canonical(entry.project) ?? entry.project,
            meta: taskMeta.parse({ priority, description, tags, time, minutes }),
            createdAt: at,
            completedAt: null,
          });
        }
        for (const row of copied) {
          await verifySelection(row);
          await pinTodoist(row);
        }
        state.items.unshift(...copied);
      } else if (cmd.action === "batch") {
        const ids = new Set(cmd.ids);
        const selected = state.items.filter((t) => ids.has(t.id));
        if (selected.length !== ids.size)
          throw new TodoError(409, "The selection changed. Refresh and retry.");
        for (const row of selected) {
          if ("project" in cmd.patch) row.project = canonical(cmd.patch.project) ?? cmd.patch.project;
          else if ("toggleGoal" in cmd.patch) {
            const goal = cmd.patch.toggleGoal;
            if (row.meta?.goal && row.meta.goal !== goal)
              throw new TodoError(409, "A task belongs to another goal. Open that task to change its goal.");
            row.meta = taskMeta.parse({ ...row.meta, goal: row.meta?.goal === goal ? null : goal });
          } else {
            if ("priority" in cmd.patch && cmd.patch.priority !== (row.meta?.priority ?? "normal"))
              releaseFields(row, ["priority"]);
            row.meta = taskMeta.parse({ ...row.meta, ...cmd.patch });
          }
        }
      } else if (cmd.action === "saveProject" || cmd.action === "removeProject") {
        // A task group can be promoted to a project without importing or duplicating tasks.
        const old = cmd.previous;
        if (old !== null && canonical(old) !== old) throw new TodoError(404, "Project no longer exists.");
        const projects = state.projects ?? [];
        const index = projects.findIndex((p) => p.name === old);
        if (cmd.action === "removeProject") {
          if (index >= 0) {
            const id=projects[index].id;
            if (id && state.checkIns) state.checkIns = state.checkIns.filter(r => r.projectId !== id);
            if(id&&state.releases)state.releases=state.releases.filter(r=>r.projectId!==id);
            projects.splice(index,1);
          }
          if (state.reports) state.reports = state.reports.filter((r) => r.project !== old);
          if (state.history) state.history = state.history.filter((r) => r.name !== old);
          for (const t of state.items) if (t.project === old) t.project = "";
        } else {
          const existing = canonical(cmd.project.name);
          if (existing && existing !== old)
            throw new TodoError(409, "That project already exists. Open its card to edit it.");
          const current = projects[index];
          if (!retainedWork(current, cmd.project, cmd.removedLinks))
            throw new TodoError(409, "Reopen the milestone to change its task links or sign off.");
          // Retain a verified association when a previous client omits the
          // optional pin. Only unlinking the URL removes that protection.
          for (const pin of current?.gitlabPins ?? []) {
            if (cmd.project.repositories?.includes(pin.repository) && !gitlabPin(cmd.project, pin.repository))
              (cmd.project.gitlabPins ??= []).push(pin);
          }
          const changedPins = cmd.project.gitlabPins?.filter((pin) =>
            !current || gitlabPin(current, pin.repository) !== pin.identity);
          const track = cmd.project.tracking;
          const readers = changedPins?.length || track?.github
            ? (await this.connections()).sources : [];
          for (const pin of changedPins ?? []) {
            if (!readers.some((s) => verifiedGitlab(s) === pin.identity &&
                gitlabRepository(s.config.target) === pin.repository))
              throw new TodoError(409, "Refresh GitLab and review the current repository identity.");
          }
          if (track) {
            if (track.start && cmd.project.target && track.start > cmd.project.target)
              throw new TodoError(400, "The project starts after its target.");
            const useMilestone =
              track.method === "github" || (track.method === "hybrid" && track.hybrid?.includes("github"));
            const choice = track.github;
            if (useMilestone) {
              if (!choice || !matchesMilestone(cmd.project, choice))
                throw new TodoError(400, "Choose a milestone for the selected repository.");
              // Only use counts from the provider or the existing local snapshot.
              const prior = current?.tracking?.github;
              const latest = connectedMilestones(readers, prior).get(milestoneKey(choice));
              if (!latest)
                throw new TodoError(409, "Refresh the repository connection and select a milestone.");
              track.github = latest.gitlab && !connectedMilestones(readers).has(milestoneKey(choice))
                ? { ...latest, gitlab: { ...latest.gitlab, paused: true } } : latest;
            } else delete track.github;
          }
          if (cmd.project.id && current?.id !== cmd.project.id)
            throw new TodoError(409, "That project changed. Reopen it before making changes.");
          const project = { ...cmd.project, id: current?.id ?? randomUUID() };
          delete project.repoKeys;
          // Changing the primary to one of the additional GitHub links
          // promotes it. Don't leave a shadow alias after the next change.
          if (project.repository && project.repositories) {
            const [primary] = projectRepositories({ repository: project.repository });
            project.repositories = project.repositories.filter((r) => r !== primary);
          }
          if (index >= 0) projects[index] = project;
          else {
            if (projects.length >= projectLimit) throw new TodoError(409, "The project library is full.");
            projects.unshift(project);
          }
          for (const t of state.items) if (t.project === old) t.project = cmd.project.name;
          for (const row of state.reports ?? []) if (row.project === old) row.project = cmd.project.name;
          for (const point of state.history ?? []) if (point.name === old) point.name = cmd.project.name;
          if (old && before.has(old)) before.set(cmd.project.name, before.get(old)!);
        }
        for (const row of projects) {
          const track = row.tracking;
          if (!old || !track?.depends?.includes(old)) continue;
          track.depends =
            cmd.action === "removeProject"
              ? track.depends.filter((name) => name !== old)
              : track.depends.map((name) => (name === old ? cmd.project.name : name));
        }
        if (!validDependencies(projects))
          throw new TodoError(409, "Choose saved projects without circular dependencies.");
        state.projects = projects;
        if (state.trackerCopies && cmd.action === "removeProject")
          state.trackerCopies = state.trackerCopies.filter(s => projects.some(p => p.id === s.project));
      } else if (cmd.action === "create" || cmd.action === "edit") {
        const project = canonical(cmd.project) ?? cmd.project;
        const fields = {
          title: cmd.title,
          project,
          dueDate: cmd.dueDate,
          repeat: cmd.repeat ?? undefined,
          ...(cmd.meta ? { meta: cmd.meta } : {}),
        };
        if (cmd.action === "create") {
          if (task) throw new TodoError(409, "This to-do already exists.");
          if (state.items.length >= todoLimit)
            throw new TodoError(409, "Remove an old to-do before adding another.");
          if (
            cmd.external &&
            state.items.some(
              (t) => t.external?.kind === cmd.external!.kind && t.external?.key === cmd.external!.key,
            )
          )
            throw new TodoError(409, "This item is already in your task list.");
          const created = {
            ...fields,
            external: cmd.external,
            follow: cmd.follow ?? undefined,
            id: cmd.id,
            createdAt: at,
            completedAt: null,
          };
          await verifySelection(created);
          await pinTodoist(created);
          state.items.unshift(created);
        } else {
          if (!task) throw new TodoError(404, "This to-do was removed.");
          if (task.completedAt && cmd.repeat)
            throw new TodoError(400, "Reopen the task before setting a repeat schedule.");
          if (task.repeat && cmd.repeat === undefined)
            throw new TodoError(409, "Reload Atlas to edit this repeating task.");
          if (cmd.repeat) delete task.todoistOrigin;
          if (cmd.relink) {
            const review = cmd.relink;
            snapshot = await this.connections();
            const source = snapshot.sources.find(s => s.config.id === review.sourceId);
            const matches = source?.data?.items.filter(t => relinkCandidate(task, source, t));
            if (!source || !task.external || source.updated !== review.updated || matches?.length !== 1 ||
                connectionKey(source, matches[0]) !== review.key || !canFollow(source, matches[0]) ||
                cmd.follow === undefined || (cmd.follow && cmd.follow.sourceId !== review.sourceId) ||
                state.items.some(t => t.id !== task.id && t.external?.key === review.key))
              throw new TodoError(409, "The proposed link changed or is already in use. Review it again.");
            task.external.key = review.key;
          }
          // A reviewed replacement gets no inherited permission. Verify every
          // selected field against the newly acknowledged, exact source.
          const old = cmd.relink ? undefined : task.follow;
          if (cmd.follow !== undefined) task.follow = cmd.follow ?? undefined;
          // Even quick edits from the Home card must take precedence over a
          // linked source. An explicitly changed value becomes manual.
          if (task.title !== fields.title && old?.fields.includes("title")) releaseFields(task, ["title"]);
          if ((task.dueDate !== fields.dueDate || !!cmd.repeat) && old?.fields.includes("dueDate"))
            releaseFields(task, ["dueDate"]);
          if (cmd.meta && cmd.meta.time !== task.meta?.time && old?.fields.includes("time"))
            releaseFields(task, ["time"]);
          if (
            cmd.meta &&
            cmd.meta.priority !== (task.meta?.priority ?? "normal") &&
            old?.fields.includes("priority")
          )
            releaseFields(task, ["priority"]);
          if (task.booking && cmd.meta && JSON.stringify(cmd.meta.block) !== JSON.stringify(task.meta?.block))
            delete task.booking;
          Object.assign(task, fields);
          await verifySelection(task, old);
          if (task.meta && !cmd.dueDate) task.meta.time = null;
        }
      } else {
        if (!task) throw new TodoError(404, "This to-do was removed.");
        if (cmd.action === "complete") {
          let completion = at;
          if (cmd.proof) {
            const source = (await this.connections()).sources.find(
              (s) => s.config.id === cmd.proof!.sourceId,
            );
            const proof = source && proofFor(task, source, Date.now());
            if (!cmd.done || !proof || proof.at !== cmd.proof.at)
              throw new TodoError(
                409,
                "This completion is no longer available. Refresh the source and review it again.",
              );
            completion = proof.at;
          }
          if (!cmd.done && task.external && task.completedAt)
            task.reopenedAt = new Date(Math.max(Date.parse(at), Date.parse(task.completedAt))).toISOString();
          if (cmd.done && state.items.some((t) => task.meta?.depends.includes(t.id) && !t.completedAt))
            throw new TodoError(409, "Finish the blocking tasks first, or unlink them in Tasks.");
          if (cmd.done && !task.completedAt && task.repeat && task.dueDate) {
            const today = localDate(
              Date.parse(at),
              cmd.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
            );
            const dueDate = nextOccurrence(task.dueDate, today, task.repeat);
            if (!dueDate)
              throw new TodoError(400, "The next date is after 2199. Turn off repeat to finish this task.");
            if (state.items.length >= todoLimit)
              throw new TodoError(409, "Remove an old task to make room for the next occurrence.");
            // Only the new task owns the schedule. Reopening history cannot spawn a second series.
            const meta = task.meta && {
              ...task.meta,
              stage: "queue" as const,
              planned: null,
              block:null,
              depends: [],
              checklist: task.meta.checklist.map((item) => ({ ...item, done: false })),
            };
            state.items.unshift({
              ...task,
              meta,
              booking: undefined,
              external: undefined,
              todoistOrigin: undefined,
              follow: undefined,
              id: randomUUID(),
              dueDate,
              createdAt: at,
            });
            delete task.repeat;
          }
          task.completedAt = cmd.done ? (task.completedAt ?? completion) : null;
        } else {
          state.items = state.items.filter((row) => row.id !== cmd.id);
          for (const row of state.items)
            if (row.meta) row.meta.depends = row.meta.depends.filter((id) => id !== cmd.id);
        }
      }
      if ((cmd.action === "edit" || cmd.action === "create") && cmd.meta) {
        const tasks = new Map(state.items.map((t) => [t.id, t]));
        const work = [...cmd.meta.depends],
          seen = new Set<string>();
        while (work.length) {
          const id = work.pop()!;
          if (seen.has(id)) continue;
          if (id === cmd.id || !tasks.has(id))
            throw new TodoError(400, "Check for circular or missing dependencies.");
          seen.add(id);
          work.push(...(tasks.get(id)?.meta?.depends ?? []));
        }
      }
      if (cmd.action !== "setProjectFocus") {
        prunePicks(state);
        syncMilestones(state);
        addHistory(state, at, before);
      }
      state.revision++;
      state.audit = state.audit.slice(-499);
      state.audit.push({
        requestId: cmd.requestId,
        hash,
        actor: "owner",
        action: cmd.action === "setProjectFocus" ? "saveProject" : cmd.action,
        id: "id" in cmd ? cmd.id : null,
        at,
      });
      const next = storeSchema.parse(state);
      if (commit) await commit(next);
      else await writeJson(this.file, next, 40_000_000);
      return response(next);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
