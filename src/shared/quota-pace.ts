import { quotaGapLimit } from "./quota-history";

export interface QuotaPoint {
  at: number;
  used: number;
  minutes: number;
  reset?: number;
}

const hour = 3_600_000;
const stale = 10 * 60_000;

/** Restrict extrapolation to a continuous, increasing segment of this provider's current window. */
export function quotaPace(points: QuotaPoint[], window: Required<QuotaPoint>, now: number) {
  const { reset, at, used, minutes } = window;
  if (
    !Number.isSafeInteger(reset) ||
    !Number.isSafeInteger(at) ||
    !Number.isSafeInteger(minutes) ||
    !Number.isFinite(used) ||
    !Number.isFinite(now) ||
    minutes < 60 ||
    minutes > 10080 ||
    used <= 0 ||
    used >= 100 ||
    at > now ||
    now - at > stale ||
    reset <= now ||
    reset - at > minutes * 60_000
  )
    return null;
  const start = reset - minutes * 60_000;
  const last = points.at(-1);
  if (last?.at !== at || last.used !== used || last.reset !== reset || last.minutes !== minutes) return null;
  const minSpan = Math.min(24 * hour, Math.max(hour, (minutes * 60_000) / 5));
  const gapLimit = Math.min(quotaGapLimit(minutes), Math.max(15 * 60_000, minSpan / 2));
  let first = last;
  let intervals = 0;
  let rises = 0;
  for (let i = points.length - 2; i >= 0; i--) {
    const p = points[i];
    if (
      p.minutes !== minutes ||
      p.reset !== reset ||
      !Number.isSafeInteger(p.at) ||
      p.at < start ||
      p.at >= first.at ||
      first.at - p.at > gapLimit ||
      !Number.isFinite(p.used) ||
      p.used < 0 ||
      p.used > first.used
    )
      break;
    if (p.used < first.used) rises++;
    first = p;
    intervals++;
  }
  const span = at - first.at;
  const delta = used - first.used;
  if (intervals < 4 || rises < 2 || span < minSpan || delta < 3) return null;
  // Do not display a date in the past, or extrapolate across a reset.
  const projectedEnd = Math.round(at + ((100 - used) * span) / delta);
  if (projectedEnd <= now) return null;
  return {
    span,
    points: intervals + 1,
    delta,
    projectedEnd: projectedEnd < reset ? projectedEnd : null,
  };
}

export function quotaForecast(points: QuotaPoint[], window: Required<QuotaPoint>, now: number) {
  const pace = quotaPace(points, window, now);
  if (!pace) return null;
  const pointsPerHour = (pace.delta * hour) / pace.span;
  const remainingAtReset = Math.max(
    0,
    100 - window.used - (pointsPerHour * (window.reset - window.at)) / hour,
  );
  return { ...pace, pointsPerHour, remainingAtReset };
}
