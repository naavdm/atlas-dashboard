import type { Design } from "@shared/designer";
import { metricSource } from "@shared/metric";
import { useSources } from "./connections";
export function MetricChoice({ w, patch }: { w: Design; patch: (p: Partial<Design>) => void }) {
  const sources = useSources();
  const list = sources.data?.sources.filter((s) => metricSource(s.config.source)) ?? [];
  const selected = list.find((s) => s.config.id === w.metricId);
  return (
    <>
      <label>
        Metric connection
        <select
          required
          value={selected?.config.id ?? ""}
          onChange={(e) => patch({ metricId: e.target.value || undefined })}
        >
          <option value="">Select a metric</option>
          {list.map((s) => (
            <option key={s.config.id} value={s.config.id}>
              {s.config.label} · {s.config.metricPath}
              {s.config.enabled ? "" : " · Paused"}
            </option>
          ))}
        </select>
      </label>
      {!list.length && <small>Choose Local JSON metric or Public JSON metric in Integrations first.</small>}
      {selected && !selected.config.history && (
        <small>History is off. Only the most recent reading in this session is available.</small>
      )}
      <label>
        Unit
        <input
          maxLength={18}
          placeholder="Optional"
          value={w.unit}
          onChange={(e) => patch({ unit: e.target.value })}
        />
      </label>
    </>
  );
}
