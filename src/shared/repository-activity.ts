import type { Connection } from "./connections";

// Keep dates independent of the Atlas host's time zone. Missing timestamps
// remain undated instead of becoming today, 1970 or an invalid rollover.
export function commitDay(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d))?$/.test(value)
  )
    return "";
  const prefix = value.slice(0, 10);
  const date = Date.parse(prefix);
  const time = Date.parse(value);
  if (
    !Number.isFinite(date) ||
    !Number.isFinite(time) ||
    new Date(date).toISOString().slice(0, 10) !== prefix
  )
    return "";
  return new Date(time).toISOString().slice(0, 10);
}

export function readsCommits(source: Connection) {
  const { config } = source;
  return config.enabled && (["github", "bitbucket"].includes(config.source) ||
    (config.source === "gitlab" && !!config.gitlabTracking));
}

export function commitsInView(sources: Connection[], now: number, week: boolean) {
  const today = new Date(now).toISOString().slice(0, 10);
  const first = new Date(now - 6 * 86400000).toISOString().slice(0, 10);
  return sources
    .filter(readsCommits)
    .flatMap((source) =>
      (source.data?.items ?? [])
        .filter((item) => item.kind === "commit")
        .map((item) => ({
          source,
          item,
          // Bitbucket's display detail includes a hash before the date.
          day: commitDay(item.detail.split(" · ").at(-1)),
        })),
    )
    .filter(({ day }) => !week || (day >= first && day <= today))
    .sort((a, b) => b.day.localeCompare(a.day));
}
