export function localDate(now: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function yearProgress(now: number, timeZone: string) {
  const [year, month, day] = localDate(now, timeZone).split("-").map(Number);
  const days = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000;
  const elapsed = (Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 86_400_000 + 1;
  return { elapsed, days, percent: Math.round(elapsed / days * 100) };
}
