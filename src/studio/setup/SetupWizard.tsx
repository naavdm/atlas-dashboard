import { reviewedWork, workChoices } from "@shared/day-sources";
import type { DayPick } from "@shared/todos";
import { DayTools, ToolPicks, taskTool } from "../DayTools";
import { counted } from "@shared/wording";
import type { SetupProjectLink } from "@shared/setup-project";
import { useUnfinishedDraft } from "../PasteTasks";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronRight, RotateCcw, Sparkles, Sunrise } from "lucide-react";
import {
  parseProposal,
  proposalText,
  setupContent,
  type SetupContent,
  type SetupPlan,
} from "@shared/setup-plan";
import { setupDraft, type SetupSnapshot } from "@shared/setup-draft";
import { starterHome } from "@shared/atlas-setup";
import { renderHomeGrid, type useHomeLayout } from "../../components/home/HomeLayout";
import { decodeLayout, type Widget } from "../../components/home/home-layout";
import { profileNames } from "../../components/home/home-screens";
import { sameLayout } from "../../components/home/home-templates";
import { LayoutPreview } from "./LayoutPreview";
import { useCalendarControl } from "../../components/home/HomeCalendar";
import { useSetupReading } from "./AIReadings";
import { AiQuota } from "../../components/home/AiQuota";
import { useDeadlines, useStudio, useTodoData, usePlannerData } from "../state";
import { ConnectionSetup } from "../IntegrationPage";
import { QuotaSetup } from "../QuotaSetup";
import { usePersonal } from "../personal-data";
import { useSources } from "../connections";
import { ErrorLine, Modal, Load, keepFieldVisible } from "../ui";
import { AssistantProposal } from "./AssistantProposal";
import { ReviewPlan, accepted } from "./ReviewPlan";
import { AimQuestion, WhereQuestion, ToolQuestion, WearableQuestion, type OpenSource } from "./Questions";
import {
  journey,
  mergeOptions,
  blankDraft,
  getDraft,
  draftKey,
  readyConnections,
  setupReadingReady,
  reviewSelection,
  type ToolChoice,
  selection,
  suggestedLayout,
  type Draft,
  type Mode,
  type Policy,
} from "./suggestions";
import { PlanRecords } from "./PlanRecords";
import { updateToolList } from "./PendingTools";
import { projectFolderAccess } from "../ProjectFolderPicker";
import { ConnectOptions } from "./Questions";
import { Fold } from "../ui";
import { useSetupSave } from "./useSetupSave";
import { loadPlan, savePlan, forgetPlan } from "./saved-plan";
import { setupUpdated } from "./device";
import "./setup.css";
type Exit = "later" | "skip" | "restart" | "switch" | "undo";

type Props = {
  home: ReturnType<typeof useHomeLayout>;
  nodes: Parameters<typeof renderHomeGrid>[2];
  mode: Mode;
  switchMode: (next: Mode) => void;
  close: (next?: string) => void;
};
type Step = Draft["step"];
const titles: Record<Step, [string, string]> = {
  start: ["What would you like to do?", "Pick as many as you like."],
  where: ["Where will you use Atlas most?", "We’ll fit the layout to your screen."],
  tools: [
    "Which tools do you use?",
    "Pick a tool to connect it now or leave it for later. You can also use Atlas on its own.",
  ],
  wearable: ["Do you wear a tracker?", "Choose your device for import and sync options."],
  assistant: ["Set up Atlas with AI", "Bring a plan from an assistant you already use."],
  review: ["Your Home, ready to review", "Check what will change before you apply it."],
};
function start(mode: Mode, id: string) {
  const draft = getDraft(id) ?? blankDraft(window.innerWidth < 900);
  if (mode === "ai") return { ...draft, step: "assistant" as const };
  if (!journey(draft).includes(draft.step)) draft.step = "start";
  return draft;
}
function clearDraft(id: string) {
  try {
    localStorage.removeItem(draftKey(id));
    setupUpdated();
  } catch {
    /* No stored answers. */
  }
}
export function SetupWizard({ home, nodes, mode, switchMode, close }: Props) {
  const { workspace, now, prefs, today } = useStudio();
  const id = workspace.id;
  const [resumed, clearResume] = useState(() => loadPlan(id, mode));
  const [draft, setDraft] = useState<Draft>(() =>
    resumed ? { ...resumed.choices, step: "review" } : start(mode, id),
  );
  const [records, stage] = useState<SetupContent | undefined>(resumed?.records);
  const [destination, assign] = useState(resumed?.projectId ?? "");
  const [choice, link] = useState<SetupProjectLink | undefined>(resumed?.projectLink);
  const [picking, pickWork] = useState(false);
  // Owner-reviewed source snapshots never enter proposalText or the
  // automatically remembered, multiple-choice questionnaire.
  const [pickedWork, stageWork] = useState<DayPick[]>(
    () => resumed?.fromTools?.map((expected) => ({ expected, id: crypto.randomUUID() })) ?? [],
  );
  const [leaving, leave] = useState<Exit>();
  const [exitError, exitIssue] = useState("");
  const [editing, editRecords] = useState(false);
  const [keep, remember] = useState(false);
  const [listError, showError] = useState("");
  const copied = useRef(false);
  const [raw, setRaw] = useState(() =>
      resumed?.ai ? proposalText({ ...resumed.ai, create: resumed.records }) : "",
    ),
    [assistant, review] = useState<SetupPlan | undefined>(resumed?.ai);
  const [toolChoice, setToolChoice] = useState<ToolChoice>();
  const [draftTools, fromDraft] = useState(!!resumed?.ai);
  function chooseTools(choice?: ToolChoice) {
    // Changing the plan invalidates any earlier offer to remember its tools.
    setToolChoice(choice);
    remember(false);
    fail("");
  }
  const [skips, skipItems] = useState<string[]>([]),
    [exclude, hide] = useState<Widget[]>(resumed?.exclude ?? []);
  const [policy, setPolicy] = useState<Policy>(() =>
    resumed?.keepLayout
      ? "keep"
      : sameLayout(home.layout, decodeLayout(starterHome("overview", true).layout))
        ? "suggest"
        : "append",
  );
  const [source, connect] = useState<OpenSource>(),
    [quota, setQuota] = useState<"codex" | "claude">();
  const [preview, show] = useState<{ records?: SetupSnapshot }>(),
    [temporary, setTemporary] = useState(false);
  const a = useSetupSave(home, resumed);
  const { saved, busy, fail } = a;
  const steps = mode === "ai" ? (["assistant", "review"] as Step[]) : journey(draft);
  const step = draft.step;
  const index = steps.indexOf(step);
  const sources = useSources();
  const planner = usePlannerData(step === "review"),
    todos = useTodoData(step === "review"),
    deadlines = useDeadlines(step === "review");
  const [accounts, showAccounts] = useState(false);
  const calendar = useCalendarControl((row) =>
    row ? connect({ source: row.config.source, connectionId: row.config.id }) : showAccounts(true),
  );
  const basePlan = assistant ? reviewSelection(assistant, toolChoice) : selection(draft);
  const plan = records ? { ...basePlan, create: records } : basePlan;
  const personal = usePersonal(plan.aims.includes("personal"));
  const codex = useSetupReading("codex");
  const claude = useSetupReading("claude");
  const checked = { codex: codex.verified, claude: claude.verified };
  const firstReader = plan.tracking !== "manual" && plan.tools?.find(
    (tool) => (tool === "codex" || tool === "claude") && checked[tool],
  );
  const manual = planner.data?.allowances?.find(({ data }) => {
    const point = data.points.at(-1);
    return point && point.at <= Date.now() && (!point.reset || point.reset > Date.now());
  });
  const firstProvider = firstReader || (manual && "manual:" + manual.data.id);
  const established = readyConnections(sources.data?.sources ?? [], now, prefs.refresh);
  const onlineTools = new Set(established
    .filter((s) => setupReadingReady(s, Math.max(now, Date.now()), prefs.refresh))
    .map((s) => s.config.source));
  // A quota-only choice is complete. A session reader that was explicitly
  // connected but returned no counters still needs attention.
  for (const tool of ["codex", "claude"] as const) {
    if (checked[tool] && !sources.data?.sources.some((s) => s.config.source === tool)) onlineTools.add(tool);
  }
  const missing = plan.tools?.filter((s) => !onlineTools.has(s)) ?? [];
  const pending = missing.length;
  useEffect(() => {
    if (!saved || !keep || copied.current || !missing.length) return;
    copied.current = true;
    if (!updateToolList(id, missing)) showError("Couldn’t save your tool list. Check storage access.");
  }, [saved, id, missing, keep]);
  const content = accepted(plan.create, skips);
  const projectLink = content.project ? choice : undefined;
  // By hand excludes previously chosen work from records, preview and device drafts.
  // Keep the choices in memory so switching back is reversible until exit.
  const copies = plan.tracking === "manual" ? [] : pickedWork;
  const fromTools = copies.length ? copies.map((row) => row.expected) : undefined;
  const choosingWork = !saved && step === "review" && (picking || !!copies.length);
  const choices = useMemo(
    () => workChoices(choosingWork ? sources.data : undefined, choosingWork ? (todos.data?.items ?? []) : []),
    [choosingWork, sources.data, todos.data?.items],
  );
  const mayChoose =
    !!copies.length ||
    (plan.tracking !== "manual" &&
      (plan.tools?.some(taskTool) ||
        sources.data?.sources.some((s) => s.config.enabled && taskTool(s.config.source))));
  const changedCopies = choosingWork && copies.some((row) => !reviewedWork(choices.options, row));
  // A retry can have been committed even if the linked item now appears
  // locally. The original request identity is the authority on replay.
  const verifying = !!a.attempt.current && "today" in a.attempt.current;
  const hasSelection = !!copies.length || !!Object.keys(content).length;
  const selected = [
    content.project && "project",
    (content.tasks?.length || copies.length) && counted((content.tasks?.length ?? 0) + copies.length, "task"),
    content.routine && "routine",
    content.goal && "goal",
    content.automation && "paused tracker",
  ]
    .filter(Boolean)
    .join(" · ");
  const projects = (todos.data?.projects ?? []).filter((p) => !p.archived);
  const canAssign = !content.project && (!!fromTools || !!content.tasks || content.goal?.source === "focus");
  const projectId = canAssign && destination ? destination : undefined;
  const missingProject = !!projectId && !projects.some((p) => p.id === projectId);
  const projectName =
    content.project?.name ?? (projectId ? projects.find((p) => p.id === projectId)?.name : undefined) ?? "";
  const health = personal.value;
  const result = suggestedLayout(
    a.base.layout,
    { ...plan, create: content },
    {
      connections: established,
      planner: planner.data,
      tasks: todos.data,
      selectedWork: !!fromTools,
      personal: !!((health?.data && !health.data.sample) || health?.manualLog?.length),
      quota: !!firstReader,
      calendars: !!calendar.items.length,
      deadline: !!deadlines.data?.items.length,
      preview: !!workspace.preview,
      budget: prefs.budget,
      personalInsights: prefs.personalInsights,
    },
    policy,
    exclude,
  );
  const defaultQuota = policy !== "keep" && !result.layout.hidden.includes("quota") ? firstProvider : undefined;
  const stale = a.stale && policy !== "keep";
  const loaded = !!planner.data && !!todos.data;
  const heading = useRef<HTMLHeadingElement>(null);
  const questionId = useId();
  const caption = saved ? "Done" : step;
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest("dialog")?.scrollTo(0, 0);
    heading.current?.parentElement?.scrollTo(0, 0);
  }, [caption]);
  useEffect(() => {
    if (saved) {
      try {
        forgetPlan(id, resumed);
      } catch {
        showError("Couldn’t remove the saved setup draft. Check browser storage.");
      }
      clearDraft(id);
      return;
    }
    // Never cache proposed titles, tasks, AI replies or wearable information.
    const { wearable: _, ...safe } = draft;
    try {
      localStorage.setItem(
        draftKey(id),
        JSON.stringify({ ...safe, step: mode === "ai" ? "assistant" : safe.step }),
      );
      setupUpdated();
    } catch {
      setTemporary(true);
    }
  }, [id, draft, mode, saved, resumed]);
  const hasDraft = !!(pickedWork.length || raw.trim() || resumed || Object.keys(plan.create ?? {}).length);
  useUnfinishedDraft(hasDraft && !saved);
  function depart(reason: Exit, confirmed = false) {
    exitIssue("");
    if (hasDraft && !confirmed) {
      leave(reason);
      return;
    }
    if (resumed && reason !== "later") {
      try {
        forgetPlan(id, resumed);
        clearResume(undefined);
      } catch {
        exitIssue("Check browser storage to remove this draft.");
        return;
      }
    }
    leave(undefined);
    if (reason === "restart" || reason === "switch") a.resetSubmission();
    if (reason === "restart") return reset();
    if (reason === "undo") return a.revert();
    if (reason === "switch") {
      setRaw("");
      return changeMode(mode === "ai" ? "guided" : "ai");
    }
    if (reason === "skip") clearDraft(id);
    close();
  }
  function keepPlan() {
    const message = savePlan(
      id,
      resumed,
      draft,
      content,
      exclude,
      assistant ? basePlan : undefined,
      projectId,
      policy === "keep",
      a.attempt.current,
      projectLink,
      fromTools,
    );
    if (message) exitIssue(message);
    else close();
  }
  function update(patch: Partial<Draft>) {
    setDraft((d) => ({ ...d, ...patch }));
    fail("");
  }
  function goTo(next: Step) {
    update({ step: next });
  }
  function changeMode(next: Mode) {
    stageWork([]);
    assign("");
    link(undefined);
    stage(undefined);
    chooseTools();
    fromDraft(false);
    review(undefined);
    skipItems([]);
    hide([]);
    switchMode(next);
    goTo(next === "ai" ? "assistant" : "start");
  }
  function reset() {
    stageWork([]);
    assign("");
    link(undefined);
    stage(undefined);
    chooseTools();
    fromDraft(false);
    review(undefined);
    setRaw("");
    hide([]);
    skipItems([]);
    switchMode("guided");
    setDraft(blankDraft(window.innerWidth < 900));
    fail("");
  }
  function previewPlan() {
    fail("");
    if (!planner.data || !todos.data) return;
    if (!hasSelection) return show({});
    if (changedCopies) return fail("Review changed tasks under From tools before previewing.");
    const accepted = setupContent.safeParse(content);
    if (!accepted.success) {
      fail("Include the tasks, project or routine your goal needs before previewing.");
      return;
    }
    const proposed = setupDraft(
      accepted.data,
      today,
      { todos: todos.data, planner: planner.data },
      new Date(now).toISOString(),
      () => crypto.randomUUID(),
      projectId,
      projectLink,
      fromTools,
    );
    if (!proposed.ok) return fail(proposed.message);
    show({ records: proposed });
  }
  function next() {
    if (step === "assistant") {
      try {
        review(parseProposal(raw));
        goTo("review");
      } catch (err) {
        fail((err as Error).message);
      }
      return;
    }
    if (step === "review") {
      if (!planner.data || !todos.data) return;
      if (!setupContent.safeParse(content).success) {
        fail(
          "The selected goal needs its linked project, routine or enough tasks. Include those items or uncheck the goal.",
        );
        return;
      }
      if (changedCopies && !verifying) return fail("Review changed tasks under From tools before applying.");
      void a
        .apply(
          policy === "keep" ? home.layout : result.layout,
          content,
          todos.data.revision,
          planner.data.revision,
          projectId,
          projectLink,
          fromTools,
          defaultQuota,
        )
        .then(() => {
          if (fromTools) void sources.refetch();
        });
      return;
    }
    goTo(steps[index + 1]);
  }
  function skip() {
    if (step === "start") update({ aims: [], step: "where" });
    else if (step === "where")
      update({
        screen: blankDraft(innerWidth < 900).screen,
        tracking: "manual",
        step: draft.aims.includes("personal") ? "wearable" : "review",
      });
    else if (step === "tools") update({ tools: [], step: steps[index + 1] });
    else if (step === "wearable")
      update({ wearable: undefined, aims: draft.aims.filter((a) => a !== "personal"), step: "review" });
  }
  const actionTitle =
    step === "assistant"
      ? "Review plan"
      : step === "review"
        ? busy
          ? "Saving…"
          : hasSelection || (policy !== "keep" && !sameLayout(home.layout, result.layout))
            ? "Apply changes"
            : "Finish setup"
        : steps[index + 1] === "review"
          ? "Review Home"
          : "Continue";
  return (
    <>
      <Modal
        title={saved ? "Setup complete" : mode === "ai" ? "AI setup" : "Guided setup"}
        close={() => (saved ? close("home") : depart("later"))}
        busy={busy}
        wide
      >
        <div className="az-wizard" data-finish={!!saved}>
          {!saved && (
            <div className="az-progress">
              <progress value={index + 1} max={steps.length} aria-label="Setup progress" />
              <span>
                Step {index + 1} of {steps.length}
              </span>
            </div>
          )}
          <div
            className="az-stage"
            onFocusCapture={keepFieldVisible}
            key={caption}
            role="region"
            aria-labelledby={questionId}
            inert={busy}
          >
            {saved && (
              <span className="az-success">
                <Check aria-hidden size={24} />
              </span>
            )}
            <h3 id={questionId} ref={heading} data-focus tabIndex={-1}>
              {saved ? "You’re ready to go" : titles[step][0]}
            </h3>
            <p>
              {saved
                ? saved.note ||
                  (saved.records
                    ? "Your selected records are in Atlas. You can change them whenever you like."
                    : plan.aims.length === 1 && plan.aims[0] === "usage"
                      ? "Use AI Usage to review readings and track your limits."
                      : "Start with a project and a few tasks, or take a look around.")
                : titles[step][1]}
            </p>
            {saved ? (
              <div className="az-stack">
                {(plan.aims.includes("usage") ||
                  plan.widgets?.some((w) => ["usage", "budget", "quota"].includes(w.id))) && (
                  <button type="button" className="az-plan" onClick={() => close("usage")}>
                    <Sparkles size={22} />
                    <span>
                      <strong>Open AI Usage</strong>
                      <small>Log tokens and costs or set a manual allowance in Tools.</small>
                    </span>
                    <ChevronRight size={17} />
                  </button>
                )}
                <button type="button" className="az-plan" onClick={() => close("plan")}>
                  <Sunrise size={23} />
                  <span>
                    <strong>Plan my day</strong>
                    <small>Choose priorities, create a project or add tasks.</small>
                  </span>
                  <ChevronRight size={17} />
                </button>
                {saved.records && <small>Recovery point saved · Before dashboard setup</small>}
                {saved.pending && (
                  <small className="st-warn">
                    Layout saved on this device. Check Home sync before switching screens.
                  </small>
                )}
                {pending > 0 && sources.data && (
                  <Fold title={pending + " " + (pending === 1 ? "tool" : "tools") + " left to connect"}>
                    <div className="az-stack">
                      {missing.map((source) => (
                        <ConnectOptions
                          key={source}
                          source={source}
                          data={sources.data!}
                          connect={connect}
                          quota={setQuota}
                        />
                      ))}
                      <button className="st-link" type="button" onClick={() => close("integrations")}>
                        Open Integrations <ChevronRight size={14} />
                      </button>
                    </div>
                  </Fold>
                )}
                {listError ? (
                  <small role="status">{listError}</small>
                ) : (
                  keep && !!pending && <small>Your setup list is in Integrations on this device.</small>
                )}
                {plan.aims.includes("plan") && (
                  <button type="button" className="st-link" onClick={() => close("tasks/files")}>
                    Import tasks from a file <ChevronRight size={14} />
                  </button>
                )}
                {plan.aims.includes("build") && (
                  <button
                    type="button"
                    className="st-link"
                    onClick={() =>
                      close(
                        projectFolderAccess(workspace.preview)
                          ? "projects/import%2Fdirectory"
                          : "projects/import%2Frepository",
                      )
                    }
                  >
                    Import an existing project <ChevronRight size={14} />
                  </button>
                )}
                {plan.aims.includes("personal") && (
                  <button type="button" className="st-link" onClick={() => close("personal")}>
                    Open Personal Status <ChevronRight size={14} />
                  </button>
                )}
              </div>
            ) : (
              <>
                {step === "start" && <AimQuestion {...{ draft, update }} />}
                {step === "where" && <WhereQuestion {...{ draft, update }} />}
                {step === "tools" && (
                  <>
                    {sources.isError && <Load query={sources} />}
                    <ToolQuestion
                      {...{ draft, update, connect }}
                      data={sources.isError ? undefined : sources.data}
                      quota={setQuota}
                      calendars={() => calendar.setSettings(true)}
                    />
                  </>
                )}
                {step === "wearable" && <WearableQuestion {...{ draft, update }} />}
                {step === "assistant" && (
                  <AssistantProposal
                    {...{ draft, update }}
                    text={raw}
                    change={(v) => {
                      stage(undefined);
                      stageWork([]);
                      link(undefined);
                      assign("");
                      chooseTools();
                      fromDraft(false);
                      review(undefined);
                      skipItems([]);
                      hide([]);
                      setRaw(v);
                      fail("");
                    }}
                  />
                )}
                {step === "review" && (
                  <>
                    <Load query={planner} />
                    <Load query={todos} />
                    {!!assistant && sources.isError && <Load query={sources} />}
                    {pickedWork.length > 0 && !copies.length && (
                      <small role="status">
                        By hand leaves {counted(pickedWork.length, "connected task")} out of this plan and
                        saved draft.
                        {assistant
                          ? " Include tools to review your picks again."
                          : " Go back to include tools again."}
                      </small>
                    )}
                    {!!resumed && (
                      <small>Review the layout for this screen again before applying your draft.</small>
                    )}
                    {stale ? (
                      <div className="az-inset">
                        <p role="status">
                          Your Home layout or active screen changed. Review it before applying this plan.
                        </p>
                        <button className="st-btn" onClick={a.refresh}>
                          Refresh preview
                        </button>
                      </div>
                    ) : (
                      loaded && (
                        <ReviewPlan
                          {...{ plan, policy, exclude, hide, result, connect, pending, keep, remember }}
                          review={
                            assistant && {
                              proposal: assistant,
                              choice: toolChoice,
                              draft: draftTools,
                              change: chooseTools,
                              wearable: plan.aims.includes("personal") && (
                                <WearableQuestion {...{ draft, update }} />
                              ),
                            }
                          }
                          projects={projects}
                          assign={(id) => {
                            assign(id);
                            fail("");
                          }}
                          projectId={projectId}
                          projectLink={projectLink}
                          canAssign={canAssign}
                          pickWork={mayChoose ? () => pickWork(true) : undefined}
                          workReview={
                            copies.length ? (
                              <div className="dp-stack">
                                <ToolPicks
                                  setup
                                  picks={copies}
                                  project={projectName}
                                  when="Today"
                                  choices={choices}
                                  busy={busy}
                                  remove={(id) => {
                                    stageWork(copies.filter((p) => p.id !== id));
                                    fail("");
                                  }}
                                />
                                {changedCopies && verifying && (
                                  <small role="status">
                                    Retry with the same choices to check an earlier save.
                                  </small>
                                )}
                              </div>
                            ) : undefined
                          }
                          editRecords={() => editRecords(true)}
                          target={a.base.profile ? profileNames[a.base.profile] : "Home · Shared layout"}
                          choose={(v) => {
                            setPolicy(v);
                            fail("");
                            hide([]);
                          }}
                          preview={previewPlan}
                          skip={skips}
                          change={(v) => {
                            skipItems(v);
                            fail("");
                          }}
                          data={sources.data}
                          quota={setQuota}
                        />
                      )
                    )}
                  </>
                )}
              </>
            )}
          </div>
          {!saved && step === "review" && (!!plan.create || !!copies.length) && (
            <small role="status" className="az-selection">
              {resumed ? "Saved draft" : "Draft"} · {selected || "No records selected"} ·{" "}
              {mergeOptions[policy]}
            </small>
          )}
          {temporary && !saved && (
            <small className="st-warn">
              Browser storage is off. Choices won’t be saved if you close setup.
            </small>
          )}
          <ErrorLine error={a.error} />
          <div className="az-footer">
            {saved ? (
              <>
                {saved.layout && a.undo && (
                  <button type="button" className="st-link" onClick={a.revert}>
                    <RotateCcw size={15} /> Undo layout
                  </button>
                )}
                <button type="button" className="st-btn primary" onClick={() => close("home")}>
                  Open Home
                  <ArrowRight size={16} />
                </button>
              </>
            ) : (
              <>
                {index > 0 ? (
                  <button
                    type="button"
                    className="st-btn"
                    disabled={busy}
                    onClick={() => goTo(steps[index - 1])}
                  >
                    <ArrowLeft size={15} />
                    Back
                  </button>
                ) : (
                  <button type="button" className="st-link" onClick={() => depart("switch")}>
                    {mode === "ai" ? (
                      <>
                        <ArrowLeft size={15} /> Guided setup
                      </>
                    ) : (
                      <>
                        <Sparkles size={15} /> Use AI
                      </>
                    )}
                  </button>
                )}
                <div className="st-tools">
                  {step !== "assistant" && step !== "review" && (
                    <button type="button" className="st-link" aria-label="Skip this step" onClick={skip}>
                      Skip
                    </button>
                  )}
                  <button
                    type="button"
                    className="st-btn primary"
                    disabled={
                      busy ||
                      (step === "review" && (!loaded || stale || missingProject)) ||
                      (step === "assistant" && !raw.trim())
                    }
                    onClick={next}
                  >
                    {actionTitle}
                    {!busy && <ArrowRight size={16} />}
                  </button>
                </div>
              </>
            )}
          </div>
          {!saved && (
            <div className="az-exit">
              <button type="button" className="st-link" disabled={busy} onClick={() => depart("skip")}>
                Exit setup
              </button>
              {a.undo && (
                <button type="button" className="st-link" disabled={busy} onClick={() => depart("undo")}>
                  Undo last layout
                </button>
              )}
              {index > 0 && (
                <button type="button" className="st-link" disabled={busy} onClick={() => depart("restart")}>
                  Start over
                </button>
              )}
              <button
                type="button"
                className="st-link az-later"
                disabled={busy}
                aria-label="Finish later"
                title={temporary ? "Choices can’t be saved here" : "Resume in Settings on this device"}
                onClick={() => depart("later")}
              >
                Finish later
                {!hasDraft && !temporary && <span>Resume in Settings</span>}
              </button>
            </div>
          )}
        </div>
      </Modal>
      {picking && (
        <DayTools
          setup
          query={sources}
          choices={choices}
          picks={copies}
          project={projectName}
          when="Today"
          close={() => pickWork(false)}
          apply={(items) => {
            stageWork(items);
            pickWork(false);
            fail("");
          }}
        />
      )}
      {leaving && (
        <Modal
          title={leaving === "later" ? "Finish later?" : "Discard your draft?"}
          close={() => leave(undefined)}
        >
          <div className="st-stack">
            {leaving === "later" ? (
              <>
                {temporary ? (
                  <p>Browser storage is off. Leave this window open to keep your changes.</p>
                ) : step === "assistant" ? (
                  <p>Review the plan first to save selected items. Pasted replies stay in this window.</p>
                ) : (
                  <p>
                    Save the selected items, including their titles{projectLink && " and chosen project link"}
                    {fromTools && " and connected task references"}, in this browser without encryption.
                    Resume in Settings. Tracker details and pasted replies stay out of the draft.
                  </p>
                )}
                <small>
                  {resumed
                    ? "Leaving without saving keeps the last saved version."
                    : temporary
                      ? "Leaving will discard the draft."
                      : "Leaving without saving keeps only your setup choices."}
                </small>
              </>
            ) : (
              <p>
                The draft and its proposed records will be discarded. Existing workspace records and
                connections stay intact.
              </p>
            )}
            <ErrorLine error={exitError} />
            <div className="st-tools">
              <button type="button" className="st-btn" data-focus onClick={() => leave(undefined)}>
                Keep editing
              </button>
              {leaving === "later" ? (
                <>
                  <button type="button" className="st-link" onClick={() => depart("later", true)}>
                    Leave without saving
                  </button>
                  {!temporary && step !== "assistant" && (
                    <button type="button" className="st-btn primary" onClick={keepPlan}>
                      Save draft and close
                    </button>
                  )}
                </>
              ) : (
                <button type="button" className="st-btn danger" onClick={() => depart(leaving, true)}>
                  Discard draft
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
      {editing && (
        <PlanRecords
          initial={content}
          initialLink={projectLink}
          projects={todos.data?.projects ?? []}
          assistant={assistant}
          names={[
            ...(todos.data?.projects ?? []).map((p) => p.name),
            ...(todos.data?.items ?? []).map((t) => t.project),
          ]}
          close={() => editRecords(false)}
          apply={(v, picked) => {
            stage(v);
            link(picked);
            skipItems([]);
            fail("");
            editRecords(false);
            if (assistant) setRaw(proposalText({ ...assistant, create: v }));
          }}
        />
      )}
      {source && (
        <ConnectionSetup
          guided
          {...source}
          close={() => connect(undefined)}
          onImported={() => {
            // A file or subscription satisfies this step without linking an account.
            // Keep the user's original assistant reply intact for Back.
            update({ tools: draft.tools.filter((tool) => tool !== source.source) });
            if (assistant)
              chooseTools({
                manual: false,
                selected: plan.tools?.filter((tool) => tool !== source.source) ?? [],
              });
          }}
        />
      )}
      {quota && <QuotaSetup initial={quota} close={() => setQuota(undefined)} returnToSetup />}
      {accounts && (
        <Modal title="Calendar accounts" close={() => showAccounts(false)}>
          <div className="st-stack">
            <Load query={sources} />
            {sources.data &&
              (["googleCalendar", "outlook"] as const).map((s) => (
                <ConnectOptions
                  key={s}
                  source={s}
                  data={sources.data!}
                  connect={(choice) => {
                    showAccounts(false);
                    connect(choice);
                    if (!draft.tools.includes(s)) update({ tools: [...draft.tools, s] });
                  }}
                  quota={setQuota}
                />
              ))}
          </div>
        </Modal>
      )}
      {calendar.dialog}
      {preview && (
        <LayoutPreview
          layout={result.layout}
          nodes={defaultQuota ? {
            ...nodes,
            quota: <AiQuota onHome companyId={id} now={now} sources={workspace.quotaSources} initialProvider={defaultQuota} />,
          } : nodes}
          records={preview.records}
          close={() => show(undefined)}
        />
      )}
    </>
  );
}
