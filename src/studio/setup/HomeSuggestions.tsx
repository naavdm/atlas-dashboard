import { Eye, LayoutDashboard, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";
import { cards, isCard } from "@shared/cards";
import { providers, type Connection } from "@shared/connections";
import { counted } from "@shared/wording";
import { profileNames } from "../../components/home/home-screens";
import {
  moveWidget,
  setWidgetChoices,
  toggleWidget,
  widgets,
  type Widget,
  type Layout,
} from "../../components/home/home-layout";
import { useSources } from "../connections";
import { go, useStudio } from "../state";
import { ErrorLine, Modal } from "../ui";
import { readyConnections, sourceWidgets } from "./suggestions";
import { useSetupSave } from "./useSetupSave";
import { LayoutPreview, type PreviewGrid } from "./LayoutPreview";
import { LayoutMap } from "./ReviewPlan";

function matches(rows: Connection[], hidden: Widget[], now: number) {
  const result = new Map<Widget, Set<string>>();
  for (const source of rows)
    for (const id of sourceWidgets(source, now)) {
      if (!hidden.includes(id)) continue;
      const reasons = result.get(id) ?? new Set<string>();
      reasons.add(providers[source.config.source]);
      result.set(id, reasons);
    }
  return [...result].map(([id, names]) => ({ id, reason: [...names].join(", ") }));
}
type Match = ReturnType<typeof matches>[number];

// Only append a card to its own lane. Existing positions, sizes, custom
// controls, display profiles and hidden items remain under the user's control.
export function showMatches(layout: Layout, choices: Widget[]) {
  let next = layout;
  for (const id of choices) {
    if (!next.hidden.includes(id)) continue;
    next = moveWidget(toggleWidget(next, id), id, isCard(id) ? cards[id].lane : "right");
    if (next.settings?.[id]) continue;
    if (id === "reviews") next = setWidgetChoices(next, id, ["all"]);
    if (id === "usage") next = setWidgetChoices(next, id, ["model", "range:30"]);
  }
  return next;
}
export function HomeSuggestions({ home, nodes }: PreviewGrid) {
  const [open, show] = useState(false);
  const { now, prefs } = useStudio();
  const query = useSources();
  const choices = useMemo(
    () => matches(readyConnections(query.data?.sources ?? [], now, prefs.refresh), home.layout.hidden, now),
    [query.data?.sources, now, prefs.refresh, home.layout.hidden],
  );
  if (!open && !choices.length) return null;
  return (
    <>
      <button className="st-link" aria-haspopup="dialog" onClick={() => show(true)}>
        <LayoutDashboard aria-hidden size={15} />
        Home suggestions{choices.length ? " · " + choices.length : ""}
      </button>
      {open && <ReviewMatches home={home} nodes={nodes} matches={choices} close={() => show(false)} />}
    </>
  );
}
function ReviewMatches({
  home,
  nodes,
  matches,
  close,
}: PreviewGrid & { matches: Match[]; close: () => void }) {
  const a = useSetupSave(home);
  const [selected, select] = useState(() => matches.map((m) => m.id));
  const [preview, view] = useState(false);
  const choices = matches.map((m) => m.id).filter((k) => selected.includes(k));
  const layout = showMatches(a.base.layout, choices);
  const profile = a.base.profile ? profileNames[a.base.profile] : "Shared layout";
  return (
    <>
      <Modal title="Home suggestions" close={close} busy={a.busy} wide>
        <div className="az-wizard">
          {a.saved ? (
            <div className="az-stack">
              <strong role="status">{a.saved.note || "Home updated · " + profile}</strong>
              {a.saved.pending && (
                <small>Saved on this device. Check Home sync before switching screens.</small>
              )}
              <div className="st-tools">
                {a.saved.layout && a.undo && (
                  <button className="st-btn" onClick={a.revert}>
                    <Undo2 size={15} aria-hidden /> Undo layout
                  </button>
                )}
                <button
                  className="st-btn primary"
                  onClick={() => {
                    close();
                    go("home");
                  }}
                >
                  Open Home
                </button>
              </div>
            </div>
          ) : a.stale ? (
            <div className="az-inset">
              <strong>Home changed while you were reviewing.</strong>
              <button className="st-btn" onClick={a.refresh}>
                Refresh preview
              </button>
            </div>
          ) : matches.length ? (
            <>
              <div className="az-between">
                <strong>{profile}</strong>
                <button className="st-link" onClick={() => view(true)}>
                  <Eye size={16} aria-hidden /> Live preview
                </button>
              </div>
              <p>
                These connections have data you can show on Home. Add what you want at the end of each column.
              </p>
              <div className="az-match-review">
                <div className="az-stack">
                  {matches.map((m) => (
                    <label key={m.id} className="az-item">
                      <input
                        type="checkbox"
                        checked={selected.includes(m.id)}
                        disabled={a.busy}
                        onChange={(e) =>
                          select(
                            e.target.checked ? [...selected, m.id] : selected.filter((id) => id !== m.id),
                          )
                        }
                      />
                      <span>
                        {widgets[m.id]}
                        <small>{m.reason}</small>
                      </span>
                    </label>
                  ))}
                </div>
                <LayoutMap layout={layout} />
              </div>
              <div className="az-footer">
                <button className="st-btn" onClick={close} disabled={a.busy}>
                  Cancel
                </button>
                <button
                  className="st-btn primary"
                  onClick={() => void a.apply(layout, {}, 0, 0)}
                  disabled={a.busy || !choices.length}
                >
                  {a.busy ? "Saving…" : "Add " + counted(choices.length, "widget")}
                </button>
              </div>
            </>
          ) : (
            <p role="status">There are no new widgets available for the connected sources.</p>
          )}
          <ErrorLine error={a.error} />
        </div>
      </Modal>
      {preview && <LayoutPreview layout={layout} nodes={nodes} close={() => view(false)} />}
    </>
  );
}
