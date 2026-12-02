// Plan dates are plain calendar days ("2026-12-03"), in the phone's own time zone.

const pad = (n: number): string => String(n).padStart(2, '0');

/** The calendar day of a Date in local time, as YYYY-MM-DD. */
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function today(): string {
  return isoDate(new Date());
}

/** True for a real YYYY-MM-DD date. */
export function isIsoDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = parse(value);
  return isoDate(d) === value;
}

export function addDays(iso: string, days: number): string {
  const d = parse(iso);
  d.setDate(d.getDate() + days);
  return isoDate(d);
}

/** "Today", "Tomorrow", "Yesterday", or a short date like "Thu, 3 Dec". */
export function dayLabel(iso: string, now: string = today()): string {
  if (iso === now) return 'Today';
  if (iso === addDays(now, 1)) return 'Tomorrow';
  if (iso === addDays(now, -1)) return 'Yesterday';
  return shortDate(iso);
}

export function shortDate(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }).format(parse(iso));
}

function parse(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}
