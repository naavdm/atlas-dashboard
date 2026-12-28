import { quotaPreference } from "../../components/home/AiQuota";
import { collectDevice, devicePoint } from "../backup-file";
import { pointSchema } from "@shared/recovery";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { type useHomeLayout } from "../../components/home/HomeLayout";
import type { Layout, Profile } from "../../components/home/home-layout";
import { forProfile, saveProfile } from "../../components/home/home-screens";
import { sameLayout } from "../../components/home/home-templates";
import { isSharedLayout } from "@shared/atlas-home-preferences";
import type { SetupContent, ApplySetupCommand } from "@shared/setup-plan";
import { workspaceRequest, WorkspaceRequestError } from "../../api/workspace";
import { endpoint, useStudio } from "../state";
import { currentPlan, type SavedPlan } from "./saved-plan";

type Home = ReturnType<typeof useHomeLayout>;
type Undo = { profile: Profile | null; before: Layout; after: Layout };
import { setupStorage, setupUpdated } from "./device";
const key = setupStorage.undo;
function readUndo(id: string, home: Home): Undo | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(key(id)) ?? "null");
    if (
      data?.profile === home.profile &&
      isSharedLayout(data.before) &&
      isSharedLayout(data.after) &&
      sameLayout(data.after, home.layout)
    )
      return data;
  } catch {
    /* A broken or expired preview cannot override the dashboard. */
  }
}
export function useSetupSave(home: Home, resumed?: SavedPlan) {
  const {
    workspace: { id },
    today,
    prefs,
  } = useStudio();
  const client = useQueryClient();
  const [base, setBase] = useState(() => ({ profile: home.profile, layout: home.layout }));
  const [saved, done] = useState<{ records: boolean; layout: boolean; pending: boolean; note: string }>();
  const [undo, setUndo] = useState(() => readUndo(id, home));
  const [busy, lock] = useState(false),
    [error, fail] = useState("");
  const writing = useRef(false);
  const retry = useRef<
    { signature: string; command: ApplySetupCommand; backedUp: boolean; localOnly?: boolean } | undefined
  >(undefined);
  // Two tabs may review the same saved draft. A shared command ID makes
  // simultaneous submissions idempotent inside the existing server journal.
  const attempt = useRef<SavedPlan["attempt"]>(resumed?.attempt ?? (resumed && { requestId: resumed.token }));
  function resetSubmission() {
    retry.current = undefined;
    attempt.current = undefined;
  }
  function draftChanged() {
    if (currentPlan(id, resumed)) return false;
    fail(
      "This draft was changed, cleared or applied in another window. Close setup and check your workspace.",
    );
    return true;
  }
  const stale = base.profile !== home.profile || !sameLayout(home.layout, base.layout);
  function refresh() {
    setBase({ profile: home.profile, layout: home.layout });
    fail("");
  }
  function checkedSave(from: Layout, to: Layout, profile: Profile | null) {
    const state = home.sync.snapshot();
    const effective = forProfile(state.prefs, profile);
    if (
      state.conflict ||
      state.failed ||
      profile !== home.profile ||
      !sameLayout(effective.layout, from) ||
      !isSharedLayout(to)
    )
      return false;
    home.sync.save(saveProfile(state.prefs, profile, { ...effective, layout: to }));
    if (home.sync.snapshot().failed) {
      home.sync.save(state.prefs);
      return false;
    }
    return true;
  }
  function revert() {
    if (!undo || !checkedSave(undo.after, undo.before, undo.profile)) {
      fail("Home changed since setup. Review your current layout before editing it again.");
      return;
    }
    setUndo(undefined);
    try {
      localStorage.removeItem(key(id));
      setupUpdated();
    } catch {
      /* No valid undo remains for this layout. */
    }
    setBase({ profile: home.profile, layout: undo.before });
    fail("");
    done({
      layout: false,
      records: !!saved?.records,
      pending: false,
      note: "The previous layout has been restored. Your records are unchanged.",
    });
  }
  async function apply(
    layout: Layout,
    create: SetupContent,
    expectedTasks: number,
    expectedPlanner: number,
    projectId?: string,
    projectLink?: ApplySetupCommand["projectLink"],
    fromTools?: ApplySetupCommand["fromTools"],
    defaultQuota?: string,
  ) {
    if (writing.current || draftChanged()) return;
    const change = !sameLayout(home.layout, layout);
    const records = !!fromTools?.length || Object.values(create).some(Boolean);
    const state = home.sync.snapshot();
    if (change && (stale || state.failed || state.conflict || !isSharedLayout(layout))) {
      fail(
        "Resolve the Home layout or browser storage issue before saving. You can also keep your current layout.",
      );
      return;
    }
    writing.current = true;
    lock(true);
    fail("");
    let added = false;
    try {
      if (records) {
        const signature = JSON.stringify([create, projectId, projectLink, fromTools]);
        if (retry.current?.signature !== signature) {
          // A lost response can survive an explicit save and restart. Replay
          // the original revisions so the server can recognize its receipt.
          const identity =
            attempt.current && "today" in attempt.current && attempt.current.today === today
              ? attempt.current
              : {
                  requestId: attempt.current?.requestId ?? crypto.randomUUID(),
                  expectedTasks,
                  expectedPlanner,
                  today,
                };
          retry.current = {
            signature,
            command: {
              ...identity,
              create,
              projectId,
              projectLink,
              fromTools,
            },
            backedUp: false,
          };
        }
        // Keep the command and its original revisions intact after a lost reply.
        const submission = retry.current;
        if (!submission.backedUp) {
          const before = await collectDevice(id, prefs, false).catch(() => undefined);
          const point = pointSchema.parse(
            await workspaceRequest(
              endpoint("recovery", id),
              "POST",
              { action: "snapshot", label: "Before dashboard setup" },
              90000,
            ),
          );
          submission.backedUp = true;
          // The server already has its verified workspace snapshot. An
          // unavailable browser database must not create another copy.
          try {
            if (before) await devicePoint(point.id, before);
            else submission.localOnly = true;
          } catch {
            submission.localOnly = true;
          }
          void client.invalidateQueries({ queryKey: ["atlas-home", "recovery", id] });
        }
        if (draftChanged()) return;
        const command = submission.command;
        attempt.current = {
          requestId: command.requestId,
          expectedTasks: command.expectedTasks,
          expectedPlanner: command.expectedPlanner,
          today: command.today,
        };
        await workspaceRequest(endpoint("apply-setup", id), "POST", command, 90000);
        added = true;
        for (const resource of ["todos", "planner", "activity"])
          void client.invalidateQueries({ queryKey: ["atlas-home", resource, id] });
      }
      let pending = false;
      if (change) {
        const action = { before: base.layout, after: layout, profile: base.profile };
        if (!checkedSave(base.layout, layout, base.profile)) {
          if (!added) {
            fail("Home changed. Review your layout and retry.");
            return;
          }
          done({
            layout: false,
            records: true,
            pending: false,
            note: "Your new records were saved. Home changed during setup, so its layout was left alone.",
          });
          return;
        }
        // The layout is committed locally. Save the initial choice before the
        // first render during sync so Home never queries a different reader.
        if (defaultQuota) {
          try {
            const preference = quotaPreference(id);
            if (!localStorage.getItem(preference)) localStorage.setItem(preference, defaultQuota);
          } catch {
            // The provider picker still works without persistent device storage.
          }
        }
        setUndo(action);
        try {
          localStorage.setItem(key(id), JSON.stringify(action));
          setupUpdated();
        } catch {
          /* In-memory undo remains available. */
        }
        await home.sync.check();
        pending = home.sync.snapshot().status !== "synced";
      }
      done({
        layout: change,
        records: added,
        pending,
        note:
          added && retry.current?.localOnly
            ? "The workspace is backed up. This browser could not save its device preferences in the recovery point."
            : "",
      });
    } catch (e) {
      if (e instanceof WorkspaceRequestError) {
        if (records && retry.current?.backedUp && !added && e.status >= 400 && e.status < 500) {
          for (const resource of ["todos", "planner"])
            void client.invalidateQueries({ queryKey: ["atlas-home", resource, id] });
          if (e.status === 409 && e.message === "This request has already been used.") {
            fail(
              "This draft already saved a different set of records. Check your workspace or retry with the original choices.",
            );
            return;
          }
          retry.current = undefined;
          // Recheck revisions after a conflict, but saving the draft again
          // must never give an already submitted request a new identity.
          if (attempt.current) attempt.current = { requestId: attempt.current.requestId };
        }
        fail(e.message);
      } else fail("Couldn’t confirm the update. Keep this window open and retry with the same choices.");
    } finally {
      writing.current = false;
      lock(false);
    }
  }
  return { saved, busy, error, fail, stale, base, refresh, apply, undo, revert, resetSubmission, attempt };
}
