import type { Range } from "./usage-period";
import type { Dimension } from "./analytics";
import { missingKey, unlinkedKey, reviewPrefix, repoPrefix } from "./usage-groups";

// A reserved range link is longer than a valid bare project name. It carries
// an aggregate time window, never account IDs, source tokens or prompt data.
type Measure = "total" | "billed" | "equivalent" | "subscription";
type Slice = "project" | "model" | "activity" | "provider" | "agent" | "job";
const prefix = "insight-records/v1/";
export function usageLink(range: Range, metric: Measure, filter?: [Slice, string]) {
  return prefix + JSON.stringify([range.first, range.last, metric, ...(filter ?? [])]);
}
function valid(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const n = Date.parse(value);
  return Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === value;
}
export function linkedUsage(detail: string, today: string) {
  if (!detail.startsWith(prefix) || detail.length > 1024) return;
  try {
    const fields: unknown = JSON.parse(detail.slice(prefix.length));
    if (!Array.isArray(fields) || ![3, 5].includes(fields.length)) return;
    const [first, last, metric, key, value] = fields;
    if (
      !valid(first) ||
      !valid(last) ||
      first > last ||
      last > today ||
      !["total", "billed", "equivalent", "subscription"].includes(metric)
    )
      return;
    if (
      fields.length === 5 &&
      (!["project", "model", "activity", "provider", "agent", "job"].includes(key) ||
        typeof value !== "string" ||
        !value ||
        value.length > 120 ||
        /[\u0000-\u001f]/.test(value))
    )
      return;
    return {
      first: first as string,
      last: last as string,
      metric: metric as Measure,
      filters: fields.length === 5 ? { [key as Slice]: value as string } : {},
    };
  } catch {
    return;
  }
}

// Home links carry the selected key, never the displayed caption. Keep the
// time range relative to today, unlike a dated Insight's evidence link.
// Even the shortest valid link exceeds the 48-character project limit.
const homePrefix = "atlas-dashboard/usage-group-by-identity/v1/";
export function groupLink(days: 7 | 30 | "all", field: Dimension, key: string) {
  return homePrefix + JSON.stringify([days, field, key]);
}
export function linkedGroup(detail: string) {
  if (!detail.startsWith(homePrefix) || detail.length > 1024) return;
  try {
    const values: unknown = JSON.parse(detail.slice(homePrefix.length));
    if (!Array.isArray(values) || values.length !== 3) return;
    const [days, field, key] = values;
    if (
      (days !== 7 && days !== 30 && days !== "all") ||
      !["agent", "provider", "model", "project", "activity", "job", "repository"].includes(field) ||
      typeof key !== "string" ||
      !key ||
      key.length > 256
    )
      return;
    if (
      /[\x00-\x1f\x7f]/.test(key) &&
      key !== missingKey &&
      !(field === "job" && key === unlinkedKey) &&
      !(
        field === "project" &&
        key.startsWith(reviewPrefix) &&
        /^[^\x00-\x1f\x7f]+$/.test(key.slice(reviewPrefix.length))
      ) &&
      !(
        field === "repository" &&
        key.startsWith(repoPrefix) &&
        /^[0-9a-f]{64}$/.test(key.slice(repoPrefix.length))
      )
    )
      return;
    return { period: String(days) as "7" | "30" | "all", filters: { [field as Dimension]: key } };
  } catch {
    return;
  }
}
