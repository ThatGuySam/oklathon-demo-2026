const formatters = new Map<string, Intl.DateTimeFormat>();

function localParts(utcMs: number, timezone: string): Record<string, number> {
  let formatter = formatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timezone, formatter);
  }
  const parts: Record<string, number> = {};
  for (const part of formatter.formatToParts(utcMs)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return parts;
}

function offsetMs(utcMs: number, timezone: string): number {
  const p = localParts(utcMs, timezone);
  const local = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
  return local - Math.floor(utcMs / 1000) * 1000;
}

/**
 * Turns a local date and time into UTC milliseconds.
 * Throws RangeError for dates and times that do not exist, including the hour skipped in spring.
 * In autumn one hour happens twice. The first one, still on daylight time, is used.
 */
export function localToUtc(date: string, time: string, timezone: string): number {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!d) throw new RangeError(`Date must look like 2027-04-17, got "${date}".`);
  const t = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!t) throw new RangeError(`Time must be from 00:00 to 23:59, got "${time}".`);

  const [year, month, day] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const local = Date.UTC(year, month - 1, day, Number(t[1]), Number(t[2]));
  const check = new Date(local);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new RangeError(`${date} is not a real date.`);
  }

  const dayMs = 86_400_000;
  const matches = [offsetMs(local - dayMs, timezone), offsetMs(local + dayMs, timezone)]
    .filter((offset) => offsetMs(local - offset, timezone) === offset)
    .map((offset) => local - offset);
  if (matches.length === 0) {
    throw new RangeError(`${time} does not exist on ${date}. The clocks skip that hour.`);
  }
  return Math.min(...matches);
}

export function minutesToTime(minutes: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** Local HH:MM, rounded to the nearest minute. */
export function utcToTime(utcMs: number, timezone: string): string {
  const p = localParts(Math.round(utcMs / 60_000) * 60_000, timezone);
  return minutesToTime(p.hour! * 60 + p.minute!);
}
