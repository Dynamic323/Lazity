/**
 * Parse user-typed schedule times, interpreted in `timeZone`.
 * Accepts: "2027-01-15 14:30", "14:30" (today, or tomorrow if passed), "in 30m" / "in 2h" / "in 1d".
 * @returns {Date|null}
 */
export function parseScheduleInput(input, timeZone, now = new Date()) {
  const s = input.trim().toLowerCase();

  const rel = s.match(/^in\s+(\d+)\s*(m|min|h|d)$/);
  if (rel) {
    const mult = { m: 60e3, min: 60e3, h: 3600e3, d: 86400e3 }[rel[2]];
    return new Date(now.getTime() + Number(rel[1]) * mult);
  }

  const full = s.match(/^(\d{4})-(\d{2})-(\d{2})[ t](\d{1,2}):(\d{2})$/);
  if (full) {
    const [, y, mo, d, h, mi] = full.map(Number);
    return zonedToUtc(y, mo, d, h, mi, timeZone);
  }

  const timeOnly = s.match(/^(\d{1,2}):(\d{2})$/);
  if (timeOnly) {
    const today = zonedParts(now, timeZone);
    let date = zonedToUtc(today.year, today.month, today.day, Number(timeOnly[1]), Number(timeOnly[2]), timeZone);
    if (date <= now) date = new Date(date.getTime() + 86400e3);
    return date;
  }
  return null;
}

export function formatInZone(date, timeZone) {
  return new Intl.DateTimeFormat('en-GB', { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function zonedParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

function zonedToUtc(y, mo, d, h, mi, timeZone) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const p = zonedParts(new Date(guess), timeZone);
  const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - guess;
  return new Date(guess - offset);
}
