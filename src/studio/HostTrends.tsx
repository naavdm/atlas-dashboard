import { useState } from "react";
import type { HostSnapshot } from "@shared/host-trends";
import { calendarClock } from "../lib/zoned";
import { counted } from "@shared/wording";
import { Trend } from "./Charts";
import { bytes } from "./feed";
import { Fold } from "./ui";

const metrics = {
  cpu: "Host CPU",
  memory: "Host memory",
  server: "Atlas server CPU",
  rss: "Atlas server memory",
};
type Field = keyof typeof metrics;

export function HostTrends({ status }: { status: HostSnapshot }) {
  const [field, choose] = useState<Field>("cpu");
  const readings = (status.history ?? []).flatMap((p) => {
    const value = p[field];
    if (value === null) return [];
    const time = calendarClock.minute(p.at) + ":" + String(new Date(p.at).getUTCSeconds()).padStart(2, "0");
    return [{ label: time, name: calendarClock.day(p.at) + " · " + time, value }];
  });
  const peak = readings.reduce((highest, r) => Math.max(highest, r.value), 0);
  const format = (v: number) => (field === "rss" ? bytes(v) : v + "%");
  if (status.preview) return null;
  return (
    <Fold title="Recent host readings">
      <label>
        Metric
        <select value={field} onChange={(e) => choose(e.target.value as Field)}>
          {(Object.keys(metrics) as Field[]).map((k) => (
            <option key={k} value={k}>
              {k === "cpu" ? "Processor load" : metrics[k]}
            </option>
          ))}
        </select>
      </label>
      {readings.length ? (
        <>
          <div className="st-between">
            <small>{counted(readings.length, "sample")}</small>
            <strong>Peak · {format(peak)}</strong>
          </div>
          {readings.length > 1 ? (
            <Trend
              key={field}
              data={readings}
              title={metrics[field] + " trend"}
              format={format}
              mode="bar"
              height={98}
              ceiling={field === "rss" ? 0 : 100}
            />
          ) : (
            <small>The next reading will start a trend.</small>
          )}
        </>
      ) : (
        <small>This metric is unavailable on the current host.</small>
      )}
      <small>
        Up to 60 readings from the past hour in this tab. Each bar represents one check, even when intervals
        differ.
      </small>
      {(field === "server" || field === "rss") && (
        <small>
          Atlas server process only. CPU is its share of total logical processor time during a short sample.
          Browser and GPU activity are excluded.
        </small>
      )}
      {status.network && (
        <div>
          <div className="st-between">
            <span>Network interfaces</span>
            <strong>{status.network.adapters}</strong>
          </div>
          <small>
            {status.network.ipv4} IPv4 · {status.network.ipv6} IPv6. Interface counts alone do not show
            internet access.
          </small>
        </div>
      )}
    </Fold>
  );
}
