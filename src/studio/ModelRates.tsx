import { useMemo, useState } from "react";
import { ArrowRight, Pencil, Plus } from "lucide-react";
import { providers } from "@shared/connections";
import { modelRate, type Rate } from "@shared/planner";
import type { Reading } from "@shared/analytics";
import { priceEdition, priceSource, referencePrice } from "@shared/usage-prices";
import { equivalentPrice } from "@shared/analytics";
import { counted } from "@shared/wording";
import { dayLabel, usePlanner, useStudio } from "./state";
import { money } from "./analytics";
import { SaveForm, FormActions, Modal } from "./ui";

const sources = modelRate.shape.source.options;
const name = (source: Rate["source"]) => (source === "local" ? "Manual" : providers[source]);
const fields = {
  input: "Input",
  output: "Output",
  cacheRead: "Cache read",
  cacheWrite: "Cache write",
  cacheWrite1h: "One-hour cache write",
};
const unique = (values: string[]) => [...new Set(values.filter(Boolean))].sort();
type Draft = Omit<Rate, "input" | "output"> & { input: number | null; output: number | null };

export function ModelRates({ rows, close }: { rows: Reading[]; close: () => void }) {
  const { today } = useStudio();
  const { data, save, busy, error, setError } = usePlanner();
  const [revision, base] = useState(data.revision);
  const [draft, set] = useState<Draft>();
  const rules = data.rates
    .map((r) => r.data)
    .sort(
      (a, b) =>
        a.provider.localeCompare(b.provider) ||
        a.model.localeCompare(b.model) ||
        b.from.localeCompare(a.from),
    );
  const counts = new Map<string, number>();
  for (const row of rows)
    if (row.equivalentRateId) counts.set(row.equivalentRateId, (counts.get(row.equivalentRateId) ?? 0) + 1);
  const detected = useMemo(() => {
    const groups = new Map<string, Pick<Rate, "source" | "provider" | "model">>();
    for (const row of rows) {
      if (!row.model || !sources.includes(row.source as Rate["source"])) continue;
      groups.set(JSON.stringify([row.source, row.provider, row.model]), {
        source: row.source as Rate["source"],
        provider: row.provider,
        model: row.model,
      });
    }
    return [...groups.values()].sort(
      (a, b) => a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model),
    );
  }, [rows]);
  // Surface only models with an exact published price and sufficient counters.
  // Choosing one starts a draft. It cannot change past valuations until saved.
  const suggested = useMemo(() => {
    const groups = new Map<string, { rate: Omit<Rate, "id">; count: number; tokens: number }>();
    const existing = new Set(
      data.rates.map(({ data: r }) => JSON.stringify([r.source, r.provider, r.model])),
    );
    for (const row of rows) {
      if (row.conflict || row.equivalent !== undefined || !row.model) continue;
      const key = JSON.stringify([row.source, row.provider, row.model]);
      if (existing.has(key)) continue;
      let group = groups.get(key);
      if (!group) {
        const source = row.source as Rate["source"];
        const identity = { source, model: row.model, provider: row.provider };
        const ref = referencePrice(identity);
        if (!ref || ref.amounts.input == null || ref.amounts.output == null) continue;
        group = {
          rate: {
            ...identity,
            ...ref.amounts,
            input: ref.amounts.input,
            output: ref.amounts.output,
            from: today,
            catalog: priceEdition,
          },
          count: 0,
          tokens: 0,
        };
        groups.set(key, group);
      }
      if (equivalentPrice(row, group.rate) === null) continue;
      group.count++;
      group.tokens += row.total;
      if (row.day < group.rate.from) group.rate.from = row.day;
    }
    return [...groups.values()]
      .filter((g) => g.count)
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, 3);
  }, [rows, data.rates, today]);
  const reference = draft && referencePrice(draft);
  // A changed model, source or price is a new custom rule. Never preserve
  // a verified reference badge after a manual edit to the underlying tariff.
  const patch = (changes: Partial<Draft>) => {
    if (draft) set({ ...draft, catalog: undefined, ...changes });
  };
  const preview = useMemo(() => {
    const parsed = modelRate.safeParse(draft);
    if (!parsed.success) return null;
    const rate = parsed.data;
    const next = rules
      .filter(
        (r) =>
          r.id !== rate.id &&
          r.source === rate.source &&
          r.model === rate.model &&
          r.provider === rate.provider &&
          r.from > rate.from,
      )
      .sort((a, b) => a.from.localeCompare(b.from))[0];
    let priced = 0,
      matched = 0,
      value = 0;
    for (const row of rows) {
      if (
        row.source !== rate.source ||
        row.provider !== rate.provider ||
        row.model !== rate.model ||
        row.day < rate.from ||
        (next && row.day >= next.from)
      )
        continue;
      matched++;
      const amount = row.conflict ? null : equivalentPrice(row, rate);
      if (amount === null) continue;
      priced++;
      value += amount;
    }
    return { priced, matched, value };
  }, [draft, rows, data.rates]);
  const existing = draft && rules.some((r) => r.id === draft.id);
  const sourceRows = rows.filter((r) => r.source === draft?.source);
  const names = unique(sourceRows.map((r) => r.provider));
  const models = unique(sourceRows.filter((r) => r.provider === draft?.provider).map((r) => r.model));
  const edit = (rate?: Rate) => {
    base(data.revision);
    setError("");
    set(
      rate ?? {
        id: crypto.randomUUID(),
        source: "local",
        provider: "",
        model: "",
        from: today,
        input: null,
        output: null,
        cacheRead: null,
        cacheWrite: null,
      },
    );
  };
  return (
    <Modal
      title={!draft ? "Model prices" : existing ? "Edit model price" : "Add model price"}
      close={close}
      busy={busy}
      wide
    >
      {!draft ? (
        <div className="st-stack">
          <p>
            Compare usage at API rates. Choose a recorded model or set your own USD prices per million tokens.
          </p>
          <small>
            Saved prices apply to the whole workspace, from the chosen local date until the next price.
            Editing a price recalculates past estimates. Charges and estimates already supplied by a source
            stay intact. Codex requires verified input and output details. Quota percentages cannot be priced.
          </small>
          <div className="st-between">
            <small>
              {counted(rows.filter((r) => r.equivalentRateId).length, "record")} priced by these rules
            </small>
            <button type="button" className="st-btn primary" onClick={() => edit()}>
              <Plus size={16} />
              Add price
            </button>
          </div>
          <div>
            {!!suggested.length && (
              <>
                <strong>Published rates available</strong>
                <small> · Review the price and start date before saving.</small>
                {suggested.map(({ rate, count }) => (
                  <button
                    type="button"
                    className="st-row"
                    key={JSON.stringify([rate.source, rate.provider, rate.model])}
                    onClick={() => edit({ ...rate, id: crypto.randomUUID() })}
                  >
                    <span className="grow">
                      <strong>{rate.model}</strong>
                      <br />
                      <small>
                        {name(rate.source)} · {rate.provider} · {counted(count, "eligible record")}
                      </small>
                    </span>
                    <span>Review price</span>
                    <ArrowRight size={15} />
                  </button>
                ))}
                {!!rules.length && <strong>Saved prices</strong>}
              </>
            )}
            {rules.map((r) => {
              const priced = counts.get(r.id) ?? 0;
              return (
                <button key={r.id} className="st-row" onClick={() => edit(r)}>
                  <div className="grow">
                    <strong>
                      {r.provider} · {r.model}
                    </strong>
                    <br />
                    <small>
                      {name(r.source)} · From {dayLabel(r.from, true)} · {money(r.input)} in /{" "}
                      {money(r.output)} out
                    </small>
                    <br />
                    <small>{priceSource(r)}</small>
                  </div>
                  <small>{counted(priced, "record")}</small>
                  <Pencil size={15} />
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <SaveForm busy={busy}
          className="st-stack"
          onSubmit={async (e) => {
            e.preventDefault();
            const value = modelRate.safeParse(draft);
            if (!value.success)
              return setError("Enter the full provider and model names and valid unit prices.");
            if (await save({ action: "rates", data: value.data }, revision)) set(undefined);
          }}
        >
          {!!detected.length && !existing && (
            <label>
              Choose a recorded model
              <select
                value={detected.findIndex(
                  (d) =>
                    d.source === draft.source && d.model === draft.model && d.provider === draft.provider,
                )}
                onChange={(e) => {
                  const pick = detected[Number(e.target.value)];
                  patch({
                    ...(pick ?? { model: "", provider: "" }),
                    input: null,
                    output: null,
                    cacheRead: null,
                    cacheWrite: null,
                    cacheWrite1h: undefined,
                    note: undefined,
                  });
                }}
              >
                <option value={-1}>Enter a model manually</option>
                {detected.map((d, i) => (
                  <option key={i} value={i}>
                    {name(d.source)} · {d.provider} · {d.model}
                    {referencePrice(d) ? " · Rate available" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="st-fields">
            <label>
              Usage source
              <select
                value={draft.source}
                onChange={(e) =>
                  patch({
                    source: e.target.value as Rate["source"],
                    provider: "",
                    model: "",
                    input: null,
                    output: null,
                    cacheRead: null,
                    cacheWrite: null,
                    cacheWrite1h: undefined,
                    note: undefined,
                  })
                }
              >
                {sources.map((k) => (
                  <option key={k} value={k}>
                    {name(k)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Effective from
              <input
                required
                type="date"
                min="2000-01-01"
                max="2199-12-31"
                value={draft.from}
                onChange={(e) => set({ ...draft, from: e.target.value })}
              />
            </label>
            <label>
              Provider
              <input
                required
                maxLength={100}
                list="rate-providers"
                value={draft.provider}
                onChange={(e) => patch({ provider: e.target.value })}
              />
            </label>
            <datalist id="rate-providers">
              {names.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </datalist>
            <label>
              Model
              <input
                required
                maxLength={100}
                list="rate-models"
                value={draft.model}
                onChange={(e) => patch({ model: e.target.value })}
              />
            </label>
            <datalist id="rate-models">
              {models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </datalist>
          </div>
          <small>
            Use the exact provider and model shown in Usage. The source, spelling and case must match.
          </small>
          {reference && (
            <div className="usage-reference">
              <div className="st-between">
                <a className="st-link" target="_blank" rel="noopener noreferrer" href={reference.url}>
                  {reference.label} ↗
                </a>
                {!draft.catalog && (
                  <button
                    className="st-btn"
                    type="button"
                    onClick={() =>
                      patch({
                        ...reference.amounts,
                        cacheWrite1h: reference.amounts.cacheWrite1h,
                        catalog: priceEdition,
                        note: undefined,
                      })
                    }
                  >
                    Use published rate
                  </button>
                )}
              </div>
              <small>
                Checked {dayLabel(priceEdition, true)} · Standard text equivalent. Excludes tools, volume
                tiers, long-context premiums and discounts. Requires a reported cache-read count for input.
                Verify the effective date.
              </small>
            </div>
          )}
          {draft.catalog && draft.from < draft.catalog && (
            <small className="st-warn">
              This start date predates the reference check. Confirm the price applied then, or choose a more
              recent date.
            </small>
          )}
          {existing && (
            <button
              className="st-link"
              type="button"
              disabled={busy}
              onClick={() => {
                set({ ...draft, id: crypto.randomUUID(), from: today });
                setError("");
              }}
            >
              Start a new price from today
            </button>
          )}
          {draft.source === "codex" && (
            <small>
              Values assume one model for the whole thread. Threads with totals only stay unpriced.
            </small>
          )}
          <strong>USD per million tokens</strong>
          <div className="st-fields">
            {(Object.keys(fields) as (keyof typeof fields)[])
              .filter(
                (k) =>
                  k !== "cacheWrite1h" ||
                  draft.cacheWrite1h !== undefined ||
                  ["anthropic", "claude"].includes(draft.source) ||
                  draft.provider.toLowerCase() === "anthropic",
              )
              .map((k) => (
                <label key={k}>
                  {fields[k]} price
                  <input
                    required={k === "input" || k === "output"}
                    type="number"
                    step="any"
                    min={0}
                    max={1000000}
                    value={draft[k] ?? ""}
                    onChange={(e) => patch({ [k]: e.target.value === "" ? null : +e.target.value })}
                  />
                </label>
              ))}
          </div>
          <small>
            Enter zero for free tokens. Leave an unknown cache price blank. A record with those cache tokens
            will remain unpriced. Reasoning already counted in output has no extra charge.
          </small>
          {draft.cacheWrite1h != null && (
            <small>
              Cache write is the five-minute rate. Entries without a duration split stay unpriced when there
              are cache writes.
            </small>
          )}
          {!draft.catalog && (
            <label>
              Pricing source or note
              <input
                maxLength={160}
                placeholder="Optional reference, such as a dated rate card"
                value={draft.note ?? ""}
                onChange={(e) => patch({ note: e.target.value || undefined })}
              />
            </label>
          )}
          {preview && (
            <div className="st-between" aria-live="polite">
              <small>
                {preview.priced} of {counted(preview.matched, "matching record")} valued
              </small>
              <strong>{preview.priced ? money(preview.value) : "—"} API equivalent</strong>
            </div>
          )}
          <FormActions
            busy={busy}
            error={error}
            save="Save price"
            message="Remove this price and recalculate estimates?"
            remove={
              existing
                ? async () => {
                    if (await save({ action: "remove", collection: "rates", id: draft.id }, revision))
                      set(undefined);
                  }
                : undefined
            }
          />
          <button type="button" className="st-link" disabled={busy} onClick={() => set(undefined)}>
            Back to prices
          </button>
        </SaveForm>
      )}
    </Modal>
  );
}
