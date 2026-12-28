import type { QuotaPoint } from "./quota-pace";
export const quotaWeek = 7 * 86400_000;
const fiveMinutes = 300_000;
const limit = 4100;
const archiveLimit = 1280;
export const quotaArchiveLimit = limit + archiveLimit;
const valid = (row: unknown, now: number, archive: boolean): row is QuotaPoint => {
  if (!row || typeof row !== "object") return false;
  const { at, used, minutes, reset } = row as QuotaPoint;
  return (
    Number.isSafeInteger(at) &&
    at > 0 &&
    at <= now &&
    at >= now - (archive ? 4 : 1) * quotaWeek &&
    Number.isFinite(used) &&
    used >= 0 &&
    used <= 100 &&
    Number.isSafeInteger(minutes) &&
    minutes > 0 &&
    minutes <= 525600 &&
    (reset === undefined || (Number.isSafeInteger(reset) && reset > at && reset <= 8_640_000_000_000_000))
  );
};

// An older tab or delayed response cannot erase newer data. Keep one numeric
// observation per five-minute bucket plus a prior reset or correction.
export function quotaHistory(previous: unknown, latest: unknown, now: number, after = 0, archive = false) {
  const values = new Map<string, QuotaPoint>();
  const candidates = [previous, latest]
    .flatMap((rows) => (Array.isArray(rows) ? rows.slice(-quotaArchiveLimit) : []))
    .filter((row): row is QuotaPoint => valid(row, now, archive));
  for (const row of candidates.sort((a, b) => a.at - b.at)) {
    const { minutes, at, used, reset } = row;
    // Never let the first new reader sample evict the last sample from the
    // old connection, including when both fall inside the same time bucket.
    // Older history contains real samples, never synthetic means. Keep
    // reset edges and corrections even within a reduced-detail bucket.
    const bucket = at < now - quotaWeek ? 3_600_000 : fiveMinutes;
    const key = (at <= after ? "past:" : "") + minutes + ":" + bucket + ":" + Math.floor(at / bucket);
    const old = values.get(key);
    // A downward correction or reset revision inside one bucket can otherwise
    // disappear before the forecast sees it. Keep the last discontinuity too.
    if (old && at > old.at) {
      if (old.reset && old.reset <= at) values.set(key + ":reset", old);
      else if (old.reset !== reset || old.used > used) values.set(key + ":prior", old);
    }
    values.set(key, { minutes, at, used, ...(reset !== undefined && { reset }) });
  }
  const sorted = [...values.values()].sort((a, b) => a.at - b.at || a.minutes - b.minutes);
  if (!archive) return sorted.slice(-limit);
  const recent = sorted.findIndex((row) => row.at >= now - quotaWeek);
  if (recent === -1) return sorted.slice(-archiveLimit);
  return [...sorted.slice(Math.max(0, recent - archiveLimit), recent), ...sorted.slice(recent).slice(-limit)];
}

// A forecast must never bridge a gap the chart marks as unobserved.
export const quotaGapLimit = (minutes: number) =>
  Math.max(30 * 60_000, Math.min(3 * 3_600_000, minutes * 12_000));

export function quotaLines(rows: QuotaPoint[], used: boolean) {
  const first = rows[0].at,
    span = Math.max(1, rows.at(-1)!.at - first);
  const x = (at: number) => 4 + (292 * (at - first)) / span;
  const y = (row: QuotaPoint) => 68 - (used ? row.used : 100 - row.used) * 0.64;
  const xy = (row: QuotaPoint) => x(row.at).toFixed(2) + "," + y(row).toFixed(2);
  const resets: { index: number; at: number }[] = [];
  const gaps: number[] = [];
  const changes: number[] = [];
  const dotted: string[] = [],
    clips: string[] = [],
    ends: string[] = [];
  const clip = (a: number, b: number) => {
    if (b > a)
      clips.push(
        "M" +
          x(rows[a].at).toFixed(2) +
          " 0H" +
          x(rows[b].at).toFixed(2) +
          "V72H" +
          x(rows[a].at).toFixed(2) +
          "Z",
      );
  };
  let start = 0;
  for (let i = 1; i < rows.length; i++) {
    const current = rows[i],
      previous = rows[i - 1];
    // Never infer a reset from a falling percentage, a rolling limit or
    // a shifted future reset. Require the previous reported boundary to pass.
    const crossed = !!previous.reset && previous.reset <= current.at;
    const reset = crossed && !!current.reset && current.reset > current.at;
    const changed = !reset && (crossed || current.used < previous.used);
    if (reset) resets.push({ index: i, at: previous.reset! });
    if (changed) changes.push(i);
    const gap = current.at - previous.at > quotaGapLimit(previous.minutes);
    if (gap) gaps.push(i);
    if (gap || reset || changed) {
      // Draw only a dotted bridge between observations. Clip both the solid
      // stroke and the area fill out of intervals we cannot characterize.
      dotted.push("M" + xy(previous) + "L" + xy(current));
      ends.push("M" + xy(previous) + "h0", "M" + xy(current) + "h0");
      clip(start, i - 1);
      start = i;
    }
  }
  if (dotted.length) clip(start, rows.length - 1);
  return {
    x,
    y,
    span,
    resets,
    gaps,
    changes,
    segments: dotted.join(" "),
    clip: clips.join(" "),
    ends: ends.join(" "),
    line: rows.map(xy).join(" "),
  };
}

// Compare the nearest observed x coordinate with binary search. Long histories
// should not rebuild thousands of SVG points for each pointer movement.
export function nearestQuota(rows: QuotaPoint[], at: number) {
  let lo = 0,
    hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].at < at) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && at - rows[lo - 1].at < rows[lo].at - at ? lo - 1 : lo;
}
