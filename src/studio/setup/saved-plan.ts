import { z } from "zod";
import { setupProjectLink, type SetupProjectLink } from "@shared/setup-project";
import { homeWidgetIds } from "@shared/atlas-home-preferences";
import {
  setupContent,
  setupWork,
  setupPlan,
  parseProposal,
  type ApplySetupCommand,
  type SetupContent,
  type SetupPlan,
} from "@shared/setup-plan";
import { draftSchema, getDraft, type Draft, type Mode } from "./suggestions";
import { setupStorage, setupUpdated } from "./device";

// Never persist an unconfirmed command. Only its retry coordinates travel
// with an explicitly saved draft, alongside the records actually selected.
const identity = z.object({ requestId: z.string().uuid() }).strict();
const attempt = z.union([
  identity,
  identity.extend({
    expectedTasks: z.int().nonnegative(),
    expectedPlanner: z.int().nonnegative(),
    today: z.iso.date(),
  }),
]);

// Explicit "Save draft" stores structured, checked fields only. Never persist
// the pasted reply or the wearables answer. Re-run permission and layout
// checks when resuming, including a new choice about sharing a layout.
const schema = z
  .object({
    version: z.literal(1),
    token: z.string().uuid(),
    choices: draftSchema.omit({ wearable: true }),
    exclude: z.array(z.enum(homeWidgetIds)).max(homeWidgetIds.length),
    records: setupContent,
    fromTools: setupWork.optional(),
    projectId: z.string().uuid().optional(),
    projectLink: setupProjectLink.optional(),
    ai: setupPlan.omit({ create: true }).optional(),
    keepLayout: z.literal(true).optional(),
    attempt: attempt.optional(),
  })
  .strict()
  .refine((v) => !v.projectLink || (!!v.records.project && !v.projectId))
  .refine((v) => !!v.ai === (v.choices.step === "assistant"));
export type SavedPlan = z.infer<typeof schema>;

const draftLimit = 65536;
function read(id: string) {
  try {
    const raw = localStorage.getItem(setupStorage.records(id));
    if (!raw || raw.length > draftLimit) return;
    const saved = schema.parse(JSON.parse(raw));
    if (saved.ai) parseProposal(JSON.stringify({ ...saved.ai, create: saved.records }));
    return saved;
  } catch {
    // Invalid browser storage must not enter the proposed records.
  }
}
export function findSetup(id: string) {
  return read(id)?.choices ?? getDraft(id);
}
export function loadPlan(id: string, mode: Mode) {
  const saved = read(id);
  return saved && !!saved.ai === (mode === "ai") ? saved : undefined;
}

export function currentPlan(id: string, previous?: SavedPlan) {
  return !previous || read(id)?.token === previous.token;
}

export function forgetPlan(id: string, previous: SavedPlan | undefined) {
  if (!previous) return;
  if (read(id)?.token !== previous.token) return;
  localStorage.removeItem(setupStorage.records(id));
  setupUpdated();
}
export function savePlan(
  id: string,
  previous: SavedPlan | undefined,
  draft: Draft,
  records: SetupContent,
  exclude: SavedPlan["exclude"],
  assistant?: SetupPlan,
  projectId?: string,
  keepLayout?: boolean,
  attempt?: SavedPlan["attempt"],
  projectLink?: SetupProjectLink,
  fromTools?: ApplySetupCommand["fromTools"],
) {
  const { wearable: _, ...safe } = draft;
  const choices = { ...safe, step: assistant ? ("assistant" as const) : ("review" as const) };
  const { create: __, ...ai } = assistant ?? {};
  const data = schema.safeParse({
    version: 1,
    token: crypto.randomUUID(),
    choices,
    records,
    fromTools,
    projectId,
    projectLink,
    exclude,
    keepLayout: keepLayout || undefined,
    attempt,
    ai: assistant ? ai : undefined,
  });
  if (!data.success) return "Check the selected records and goal links before saving your draft.";
  if (assistant) {
    try {
      parseProposal(JSON.stringify({ ...data.data.ai, create: data.data.records }));
    } catch {
      return "Check the selected records and keep the plan under 24 KB.";
    }
  }
  try {
    const key = setupStorage.records(id);
    if (localStorage.getItem(key) !== null && read(id)?.token !== previous?.token)
      return "Another draft is saved here. Resume it in Settings or clear it in Storage first.";
    if (previous && read(id)?.token !== previous.token)
      return "The saved draft changed in another window. Keep this window open to review your changes.";
    const encoded = JSON.stringify(data.data);
    if (encoded.length > draftLimit)
      return "This draft is too large to reopen. Select fewer tasks or apply the plan now.";
    localStorage.setItem(key, encoded);
    setupUpdated();
    return "";
  } catch {
    return "Couldn’t save the draft. Check browser storage or keep editing here.";
  }
}
