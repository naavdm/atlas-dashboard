import { useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Bot,
  CalendarDays,
  Check,
  ChevronRight,
  CircleCheckBig,
  CodeXml,
  Cpu,
  Laptop,
  Monitor,
  PencilLine,
  RefreshCw,
  SlidersHorizontal,
  Smartphone,
  Target,
  Timer,
  Watch,
  type LucideIcon,
} from "lucide-react";
import { aims, screens, trackingModes } from "@shared/setup-plan";
import { sources } from "@shared/wearables";
import { providers, type Source, type Connections } from "@shared/connections";
import { connectionHealth } from "@shared/connection-health";
import { useStudio } from "../state";
import { HomeTwin } from "../../components/home/HomeTwin";
import { DetectSources } from "../DetectSources";
import { integrationBlock } from "../IntegrationPage";
import { connectionMethod } from "../ConnectionStatus";
import { AIReadings } from "./AIReadings";
import { setupReadingReady, toolGroups, type Draft } from "./suggestions";
import { Fold } from "../ui";

type Choice = [string, LucideIcon, string?];
const purpose: Record<Draft["aims"][number], Choice> = {
  plan: ["Plan my day", CircleCheckBig, "Tasks and calendar"],
  build: ["Build projects", CodeXml, "Repos, issues and progress"],
  focus: ["Stay focused", Timer, "Timers and daily priorities"],
  usage: ["Track AI usage", Bot, "Models, quotas and agents"],
  habits: ["Build habits", Target, "Routines and goals"],
  personal: ["Follow my health", Activity, "Wearables and manual logs"],
  system: ["Watch my systems", Cpu, "Computer and services"],
};
const devices: Record<Draft["screen"], Choice> = {
  desk: ["Computer", Laptop, "Laptop or desktop"],
  display: ["Second screen", Monitor, "Monitor or TV"],
  mobile: ["On the go", Smartphone, "Phone or tablet"],
};
const tracking: Record<Draft["tracking"], Choice> = {
  manual: ["By hand", PencilLine, "Local tools only"],
  both: ["A mix", SlidersHorizontal, "Pick what to connect"],
  connected: ["From my tools", RefreshCw, "Start with connections"],
};
type Props = { draft: Draft; update: (d: Partial<Draft>) => void };
function Option({ choice, active, toggle }: { choice: Choice; active: boolean; toggle: () => void }) {
  const [label, Icon, note] = choice;
  return (
    <button type="button" className="az-option" aria-pressed={active} onClick={toggle}>
      <Icon aria-hidden size={21} />
      <span>
        <strong>{label}</strong>
        {note && <small>{note}</small>}
      </span>
      <span className="az-tick">{active && <Check size={13} aria-hidden />}</span>
    </button>
  );
}
export function AimQuestion({ draft, update }: Props) {
  return (
    <div className="az-options" role="group" aria-label="What matters to you">
      {aims.map((a) => (
        <Option
          key={a}
          choice={purpose[a]}
          active={draft.aims.includes(a)}
          toggle={() => update({ aims: toggleItem(draft.aims, a) })}
        />
      ))}
    </div>
  );
}
export function WhereQuestion({ draft, update }: Props) {
  return (
    <div className="az-stack">
      <div className="az-options az-trio" role="group" aria-label="Screen">
        {screens.map((a) => (
          <Option
            key={a}
            choice={devices[a]}
            active={draft.screen === a}
            toggle={() => update({ screen: a })}
          />
        ))}
      </div>
      <h3>How would you like to track things?</h3>
      <div className="az-options az-trio" role="group" aria-label="Tracking">
        {trackingModes.map((a) => (
          <Option
            key={a}
            choice={tracking[a]}
            active={draft.tracking === a}
            toggle={() => update({ tracking: a })}
          />
        ))}
      </div>
      <small>Planning, projects and timers work offline. Every connection is optional.</small>
    </div>
  );
}
export function toggleItem<T>(list: T[], item: T) {
  return list.includes(item) ? list.filter((a) => a !== item) : [...list, item];
}
export type OpenSource = { source: Source; target?: string; connectionId?: string };
type Tools = {
  data: Connections;
  connect: (row: OpenSource) => void;
  quota: (provider: "codex" | "claude") => void;
};
export function ConnectOptions({
  source, data, connect, quota, intent,
}: { source: Source; intent?: { origin: string; remove: () => void } } & Tools) {
  const { now, prefs } = useStudio();
  const clock = Math.max(now, Date.now());
  const matches = data.sources.filter((s) => s.config.source === source);
  const existing =
    matches.find((s) => setupReadingReady(s, clock, prefs.refresh)) ??
    matches.find((s) => connectionHealth(s, now, prefs.refresh).state === "connected") ?? matches[0];
  const health = existing && connectionHealth(existing, now, prefs.refresh);
  const block = integrationBlock(source, data);
  if (source === "codex" || source === "claude") {
    const name = source === "codex" ? "Codex" : "Claude Code";
    return (
      <section className="az-source az-reader" aria-label={name + " tracking"}>
        <div className="az-between">
          <h3>{name}</h3>
          {intent && (
            <button type="button" className="st-link" onClick={intent.remove}
              aria-label={"Remove " + providers[source] + " from plan"}>
              Remove
            </button>
          )}
        </div>
        {intent && <small>{intent.origin}</small>}
        <AIReadings
          provider={source}
          row={existing}
          blocked={!!block}
          manage={() => connect({ source, connectionId: existing?.config.id })}
          quota={quota}
        />
      </section>
    );
  }
  return (
    <div className="az-source">
      <div>
        <strong>{providers[source]}</strong>
        {intent && <small>{intent.origin}</small>}
        <small className={health?.state === "connected" ? "st-good" : ""}>
          {health?.label ?? (block || connectionMethod(source))}
        </small>
      </div>
      <div className="st-tools">
        {intent && (
          <button type="button" className="st-link" onClick={intent.remove}
            aria-label={"Remove " + providers[source] + " from plan"}>
            Remove
          </button>
        )}
        <button
          type="button"
          className="st-btn"
          onClick={() => connect({ source, connectionId: existing?.config.id })}
        >
          {block ? "Details" : existing ? "Manage" : "Connect"}
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}
export function ToolQuestion({
  draft,
  update,
  data,
  connect,
  quota,
  calendars,
}: { calendars: () => void; data?: Connections } & Props & Omit<Tools,"data">) {
  const [more, expand] = useState(false);
  // Keep earlier choices visible and removable if someone goes Back to
  // change their plans. Freeze the order while navigating with a keyboard.
  const [initialTools] = useState(draft.tools);
  const visible = toolGroups.filter(
    (g) =>
      !draft.aims.length ||
      draft.aims.some((a) => g.aims.includes(a)) ||
      [...g.items, ...(g.more ?? [])].some((s) => initialTools.includes(s)),
  );
  const groups = more ? [...visible, ...toolGroups.filter((g) => !visible.includes(g))] : visible;
  const pick = (source: Source) => {
    if (!draft.tools.includes(source)) update({ tools: [...draft.tools, source] });
  };
  function chips(items: Source[]) {
    return items.map((source) => (
      <button
        type="button"
        className="az-chip"
        key={source}
        aria-pressed={draft.tools.includes(source)}
        onClick={() => update({ tools: toggleItem(draft.tools, source) })}
      >
        {draft.tools.includes(source) && <Check size={15} />}
        {source === "codex" ? "Codex" : source === "claude" ? "Claude Code" : providers[source]}
      </button>
    ));
  }
  return (
    <div className="az-groups">
      {!data && <small role="status">Connection details aren’t available yet. Pick tools now and finish connecting them later.</small>}
      {data && (draft.aims.includes("build") || draft.aims.includes("usage")) && (
        <DetectSources
          data={data}
          connect={(source, target, connectionId) => {
            pick(source);
            connect({ source, target, connectionId });
          }}
        />
      )}
      {groups.map((g) => (
        <section key={g.title}>
          <h3>{g.title}</h3>
          <div className="az-chips" role="group" aria-label={g.title}>
            {chips([...g.items, ...(g.more ?? []).filter((s) => initialTools.includes(s))])}
            {g.items.includes("outlook") && (
              <button type="button" className="az-chip" onClick={calendars}>
                <CalendarDays size={15} /> iCalendar <ArrowUpRight size={13} />
              </button>
            )}
          </div>
          {g.more?.some((s) => !initialTools.includes(s)) && (
            <Fold
              title={
                g.items.includes("codex")
                  ? "More AI tools"
                  : g.items.includes("todoist")
                    ? "More task services"
                    : "More system and cloud tools"
              }
            >
              <div className="az-chips">{chips(g.more.filter((s) => !initialTools.includes(s)))}</div>
            </Fold>
          )}
          {g.items.includes("codex") && draft.tools.some((s) => s === "codex" || s === "claude") && (
            <small>Choose usage, quota or both. You can also enter readings by hand at review.</small>
          )}
          {data && [...g.items, ...(g.more ?? [])]
            .filter((s) => draft.tools.includes(s))
            .map((source) => (
              <ConnectOptions key={source} {...{ source, data, connect, quota }} />
            ))}
        </section>
      ))}
      {!more && groups.length < toolGroups.length && (
        <button className="st-link" type="button" onClick={() => expand(true)}>
          Show other connections
        </button>
      )}
    </div>
  );
}
export function WearableQuestion({ draft, update }: Props) {
  const { workspace } = useStudio();
  return (
    <div className="az-stack">
      <div className="az-chips" role="group" aria-label="Wearable">
        {(Object.keys(sources) as (keyof typeof sources)[]).map((id) => (
          <button
            key={id}
            type="button"
            className="az-chip"
            aria-pressed={id === draft.wearable}
            onClick={() => update({ wearable: id })}
          >
            {draft.wearable === id ? <Check size={15} /> : <Watch size={15} />}
            {sources[id][0]}
          </button>
        ))}
        <button
          type="button"
          className="az-chip"
          aria-pressed={!draft.wearable}
          onClick={() => update({ wearable: undefined })}
        >
          Manual log
        </button>
      </div>
      {draft.wearable ? (
        <div className="az-inset">
          <strong>{sources[draft.wearable][0]}</strong>
          <p>{sources[draft.wearable][1]}</p>
          <HomeTwin launcher initialSource={draft.wearable} companyId={workspace.id} canAnimate={false} />
        </div>
      ) : (
        <p>
          Open Personal Status after setup to record your own readings. Atlas will offer the Digital Twin once
          you have readings to show.
        </p>
      )}
      <small>
        Atlas shows synced readings and saves them on this device. Nothing here starts a measurement on your
        wrist.
      </small>
    </div>
  );
}
