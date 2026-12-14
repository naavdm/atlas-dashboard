import type { HomeDeadline } from '@shared/atlas-home';
import { localDate } from './atlas-home';
export function deadlinePresentation(item: HomeDeadline | undefined, now: number, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  if (!item) return { value: 'Choose', detail: 'Select a deadline', late: false, percent: undefined };
  const today = localDate(now, timeZone);
  const day = (value: string) => Date.parse(`${value}T00:00:00Z`) / 86400000;
  const days = Math.round(day(item.dueDate) - day(today));
  const created = day(localDate(Date.parse(item.createdAt), timeZone));
  const duration = day(item.dueDate) - created;
  return { value: days === 0 ? 'Today' : `${Math.abs(days)}d`, detail: `${days < 0 ? `${Math.abs(days)} day${days === -1 ? '' : 's'} late` : days === 0 ? 'Due today' : `${days} day${days === 1 ? '' : 's'} left`} · ${item.title}`, late: days < 0, percent: days <= 0 ? 100 : duration <= 0 ? 0 : Math.min(100, Math.max(0, (day(today) - created) / duration * 100)) };
}
