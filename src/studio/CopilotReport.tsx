import { useState } from "react";
import { Coins } from "lucide-react";
import type { Connection } from "@shared/connections";
import { counted } from "@shared/wording";
import { Fold, Panel, Stat } from "./ui";
import { SourceNote } from "./connections";
import { useMoney } from "./analytics";
import { go } from "./state";

const fmt = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 9 }).format;
const details = {
  input: "Input tokens",
  output: "Output tokens",
  cacheRead: "Cache read",
  cacheWrite: "Cache write",
  imageInput: "Image input",
  imageOutput: "Image output",
};
export function CopilotReport({ source }: { source: Connection }) {
  const money = useMoney();
  const report = source.data?.credits;
  const [limit, more] = useState(20);
  const [search, filter] = useState("");
  const rows = report?.rows ?? [];
  const subset = rows
    .filter((r) => (r.model + " " + r.sku).toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => b.gross - a.gross);
  const priced = subset.filter((r) => r.amount !== null);
  return (
    <Panel
      title={"Copilot credits · " + source.config.label}
      icon={Coins}
      tools={
        <button className="st-link" onClick={() => go("integrations", "manage:" + source.config.id)}>
          Manage source
        </button>
      }
    >
      <SourceNote source={source} />
      {report && (
        <>
          <p>
            {new Date(Date.UTC(report.year, report.month - 1)).toLocaleDateString(undefined, {
              month: "long",
              year: "numeric",
              timeZone: "UTC",
            })}{" "}
            · GitHub billing month. Separate from session data, filters and budgets.
          </p>
          {!rows.length ? (
            <p>No Copilot usage lines were returned for this billing period.</p>
          ) : (
            <>
              <label>
                Filter credit lines
                <input
                  type="search"
                  value={search}
                  onChange={(e) => {
                    filter(e.target.value);
                    more(20);
                  }}
                  placeholder="Model or SKU"
                />
              </label>
              {!!subset.length ? (
                <>
                  <div className="st-metrics">
                    <Stat
                      name="Gross credits"
                      value={fmt(subset.reduce((s, r) => s + r.gross, 0))}
                      detail={counted(subset.length, "billing line")}
                    />
                    <Stat
                      name="Net credits"
                      value={fmt(subset.reduce((s, r) => s + r.net, 0))}
                      detail="After discounts"
                    />
                    <Stat
                      name="Reported net amount"
                      value={priced.length ? money(priced.reduce((s, r) => s + r.amount!, 0)) : "—"}
                      detail={priced.length + " of " + subset.length + " lines priced"}
                    />
                  </div>
                  <small>
                    Expand a line to inspect each reported token category. Categories may overlap. Missing
                    counts appear as a dash.
                  </small>
                  {subset.slice(0, limit).map((row, i) => (
                    <Fold
                      key={i + "-" + row.model}
                      title={(row.model || "Unspecified model") + " · " + fmt(row.gross) + " credits"}
                    >
                      <p>
                        {row.sku || "Copilot"} · {fmt(row.net)} net credits
                        {row.discount !== null && " · " + fmt(row.discount) + " discounted"}
                        {row.amount !== null && " · " + money(row.amount) + " net"}
                      </p>
                      {Object.entries(details).map(([field, name]) => {
                        const value = row[field as keyof typeof details];
                        return (
                          <div key={field} className="st-row">
                            <span>{name}</span>
                            <strong>{value === null ? "—" : value.toLocaleString()}</strong>
                          </div>
                        );
                      })}
                    </Fold>
                  ))}
                  {subset.length > limit && (
                    <button className="st-link" onClick={() => more(limit + 20)}>
                      More billing lines
                    </button>
                  )}
                </>
              ) : (
                <p>No billing lines match this filter.</p>
              )}
            </>
          )}
        </>
      )}
    </Panel>
  );
}
