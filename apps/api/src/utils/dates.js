export function tzOffsetMinutes(date, timeZone = 'UTC') {
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || 'UTC',
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const parts = Object.fromEntries(dtf.formatToParts(date).map((part) => [part.type, part.value]));
    const hour = parts.hour === '24' ? 0 : Number(parts.hour);
    const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), hour, Number(parts.minute), Number(parts.second));
    return Math.round((asUtc - date.getTime()) / 60000);
  } catch {
    return 0;
  }
}

export function startOfDayInTz(date, timeZone = 'UTC') {
  const offset = tzOffsetMinutes(date, timeZone);
  const shifted = new Date(date.getTime() + offset * 60000);
  const startMs = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - offset * 60000;
  return new Date(startMs);
}

export function addDays(date, days) {
  return new Date(date.getTime() + days * 86400000);
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function shiftedDate(date, timeZone) {
  return new Date(date.getTime() + tzOffsetMinutes(date, timeZone) * 60000);
}

export function dayKey(date, timeZone = 'UTC') {
  const d = shiftedDate(date, timeZone);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function bucketKey(date, granularity, timeZone = 'UTC') {
  const d = shiftedDate(date, timeZone);
  if (granularity === 'monthly') return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
  if (granularity === 'weekly') {
    const weekday = (d.getUTCDay() + 6) % 7;
    const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - weekday));
    return `${monday.getUTCFullYear()}-${pad(monday.getUTCMonth() + 1)}-${pad(monday.getUTCDate())}`;
  }
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function bucketLabel(key, granularity) {
  const [year, month, day] = key.split('-').map(Number);
  if (granularity === 'monthly') {
    return new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1)));
  }
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day || 1)));
}

export function enumerateBuckets(from, to, granularity, timeZone) {
  const keys = [];
  const seen = new Set();
  const cursor = startOfDayInTz(from, timeZone);
  const limit = 800;
  let steps = 0;
  while (cursor < to && steps < limit) {
    const key = bucketKey(cursor, granularity, timeZone);
    if (!seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
    cursor.setTime(cursor.getTime() + 86400000);
    steps += 1;
  }
  return keys.map((key) => ({ key, label: bucketLabel(key, granularity), salesMinor: 0, orders: 0, collectedMinor: 0 }));
}

export function resolveDateRange(query, timeZone, defaultDays = 30) {
  const now = new Date();
  const todayStart = startOfDayInTz(now, timeZone);
  let to = query.to ? new Date(query.to) : addDays(todayStart, 1);
  let from = query.from ? new Date(query.from) : addDays(todayStart, -(defaultDays - 1));
  if (Number.isNaN(from.getTime())) from = addDays(todayStart, -(defaultDays - 1));
  if (Number.isNaN(to.getTime())) to = addDays(todayStart, 1);
  if (from >= to) from = addDays(to, -1);
  return { from, to };
}
