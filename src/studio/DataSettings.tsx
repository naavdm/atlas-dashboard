import { useState } from "react";
import { Coins, Fingerprint, ChevronRight } from "lucide-react";
import { currencies, displayRate, formatMoney } from "@shared/currency";
import { providers } from "@shared/connections";
import { dateStamp, go, useStudio } from "./state";
import { useSources } from "./connections";
import { connectionMethod } from "./ConnectionStatus";
import { useUsage } from "./analytics";
import { ModelRates } from "./ModelRates";
import { ProjectRules } from "./ProjectRules";
import { Load, Modal, Panel } from "./ui";

type Close = { close: () => void };
function Currency({ close }: Close) {
  const { prefs, configure } = useStudio();
  const initial = prefs.displayRate;
  const [code, select] = useState<string>(initial?.currency ?? "USD");
  const [raw, set] = useState(initial ? String(initial.perUsd) : "");
  const inUSD = code === "USD";
  const rate = displayRate.safeParse({ currency: code, perUsd: inUSD ? 1 : Number(raw), saved: Date.now() });
  const names = new Intl.DisplayNames(undefined, { type: "currency" });
  return (
    <Modal title="Display currency" close={close}>
      <form
        className="st-stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (!rate.success) return;
          configure({ displayRate: inUSD ? null : { ...rate.data, saved: Date.now() } });
          close();
        }}
      >
        <label>
          Currency on this device
          <select
            value={code}
            onChange={(e) => {
              const next = e.target.value;
              select(next);
              set(initial?.currency === next ? String(initial.perUsd) : "");
            }}
          >
            {currencies.map((id) => (
              <option key={id} value={id}>
                {id} · {names.of(id)}
              </option>
            ))}
          </select>
        </label>
        {!inUSD && (
          <>
            <label>
              {code} per US dollar
              <input
                required
                inputMode="decimal"
                type="number"
                step="any"
                min={0.00000001}
                max={1000000000}
                value={raw}
                onChange={(e) => set(e.target.value)}
              />
            </label>
            <small>
              Enter your own reference rate. It applies to past and future totals until you update it. Atlas
              never fetches exchange rates.
            </small>
            {initial?.currency === code && <small>Rate saved {dateStamp(initial.saved)}</small>}
          </>
        )}
        <output aria-live="polite">
          {rate.success
            ? "$10.00 USD → " + formatMoney(rate.data)(10)
            : "Enter a positive rate to preview totals."}
        </output>
        <small>
          Amounts marked ≈ are estimates. Entries, model prices, budget input and data exports stay in USD.
        </small>
        <div className="st-tools">
          <button className="st-btn primary" disabled={!rate.success}>
            Save currency
          </button>
          <button type="button" className="st-btn" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}
function TrackingTool({ tool, close }: Close & { tool: "prices" | "rules" }) {
  const { data, planner, sources } = useUsage();
  const waiting = [planner, sources].find((q) => q.isPending || q.isError);
  if (waiting)
    return (
      <Modal title="AI costs and tracking" close={close}>
        <Load query={waiting} />
      </Modal>
    );
  const Tool = tool === "prices" ? ModelRates : ProjectRules;
  return <Tool rows={data} close={close} />;
}
export function CostSettings() {
  const {
    prefs: { displayRate: rate },
  } = useStudio();
  const [tool, show] = useState<"prices" | "rules" | "currency">();
  const close = () => show(undefined);
  return (
    <Panel anchor="costs" title="AI costs and tracking" icon={Coins}>
      <div className="st-between">
        <button className="st-link" onClick={() => show("currency")}>
          Display currency
        </button>
        <strong>{rate ? "≈ " + rate.currency : "USD"}</strong>
      </div>
      {rate && (
        <small>
          1 USD = {rate.perUsd} {rate.currency} · {dateStamp(rate.saved)}
        </small>
      )}
      <p>Set prices for models you use and choose which projects receive their usage.</p>
      <div className="st-tools">
        <button className="st-btn" onClick={() => show("prices")}>
          Model prices
        </button>
        <button className="st-btn" onClick={() => show("rules")}>
          Project rules
        </button>
        <button className="st-link" onClick={() => go("usage")}>
          AI Usage <ChevronRight size={14} aria-hidden />
        </button>
      </div>
      {tool === "currency" ? <Currency close={close} /> : tool && <TrackingTool tool={tool} close={close} />}
    </Panel>
  );
}

function Access({ close }: Close) {
  const sources = useSources();
  const list = sources.data?.sources ?? [];
  return (
    <Modal title="Data sources" close={close}>
      <div className="st-stack">
        <p>
          Review a source to pause access, change how often it updates or remove it from this workspace.
          Pausing keeps the saved connection.
        </p>
        <Load query={sources} />
        {sources.data && !list.length && <p>No integration sources saved in this workspace.</p>}
        {list.map(({ config: c, auth }) => (
          <div key={c.id} className="st-between">
            <div className="st-stack" style={{ gap: 3, minWidth: 0, overflowWrap: "anywhere" }}>
              <strong>{c.label}</strong>
              <small>
                {providers[c.source]} · {connectionMethod(c.source)}
              </small>
              <small>
                {c.enabled ? "Enabled" : "Paused"} ·{" "}
                {
                  {
                    none: "No credential",
                    needed: "Reconnect",
                    stored: "Encrypted credential",
                    session: "Session only",
                  }[auth]
                }
              </small>
            </div>
            <button
              className="st-btn"
              aria-label={"Manage " + c.label}
              onClick={() => go("integrations", "manage:" + c.id)}
            >
              Manage
            </button>
          </div>
        ))}
        <small>
          Quota readers and personal readings have separate controls. Copies saved as local tasks, notes or
          backups stay until you remove them.
        </small>
        <div className="st-tools">
          <button className="st-btn" onClick={() => go("integrations")}>
            Integration Center
          </button>
          <button className="st-btn" onClick={() => go("personal")}>
            Personal status
          </button>
          <button className="st-btn" onClick={() => go("usage")}>
            AI quota
          </button>
        </div>
      </div>
    </Modal>
  );
}
export function SourceSettings() {
  const [open, show] = useState(false);
  return (
    <Panel title="Data access" anchor="access" icon={Fingerprint}>
      <p>
        Connections run on the computer hosting Atlas. Review enabled readers and where credentials are kept.
      </p>
      <div className="st-tools">
        <button className="st-btn" onClick={() => show(true)}>
          Review data sources
        </button>
        <button className="st-link" onClick={() => go("integrations")}>
          Add a connection <ChevronRight size={14} aria-hidden />
        </button>
      </div>
      {open && <Access close={() => show(false)} />}
    </Panel>
  );
}
