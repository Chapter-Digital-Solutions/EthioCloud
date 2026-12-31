/**
 * Minimal 5-field cron parser (minute hour day-of-month month day-of-week).
 *
 * Timezone semantics: expressions are interpreted in Africa/Addis_Ababa
 * local time. Ethiopia is UTC+3 year-round (no daylight saving), so the
 * conversion is a fixed +3h offset — no tz database needed.
 *
 * Supported syntax per field: `*`, `*​/step`, `a`, `a-b`, `a-b/step`,
 * comma lists of those, and 3-letter names for month (JAN..DEC) and
 * day-of-week (SUN..SAT). Day-of-week accepts 0-7 (0 and 7 = Sunday).
 * When both day-of-month and day-of-week are restricted (not `*`), a day
 * matches if EITHER matches — standard Vixie-cron semantics.
 */

export const CRON_TIMEZONE = 'Africa/Addis_Ababa';
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;

const MONTH_NAMES: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const DOW_NAMES: Record<string, number> = {
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
};

export interface ParsedCron {
  expression: string;
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  domRestricted: boolean;
  dowRestricted: boolean;
}

function parseField(
  raw: string,
  min: number,
  max: number,
  names: Record<string, number> | undefined,
  label: string,
): Set<number> {
  const values = new Set<number>();
  const resolve = (token: string): number => {
    const named = names?.[token.toLowerCase()];
    if (named !== undefined) return named;
    if (!/^\d+$/.test(token)) {
      throw new Error(`Invalid ${label} value '${token}' in cron expression.`);
    }
    return Number(token);
  };
  for (const part of raw.split(',')) {
    if (!part) throw new Error(`Empty ${label} entry in cron expression.`);
    const [rangePart, stepPart, ...extra] = part.split('/');
    if (extra.length > 0) {
      throw new Error(`Invalid ${label} entry '${part}' in cron expression.`);
    }
    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart) || Number(stepPart) < 1) {
        throw new Error(`Invalid ${label} step '${stepPart}' in cron expression.`);
      }
      step = Number(stepPart);
    }
    let lo: number;
    let hi: number;
    if (rangePart === '*') {
      lo = min;
      hi = max;
    } else if (rangePart.includes('-')) {
      const [a, b, ...rest] = rangePart.split('-');
      if (rest.length > 0 || !a || !b) {
        throw new Error(`Invalid ${label} range '${rangePart}' in cron expression.`);
      }
      lo = resolve(a);
      hi = resolve(b);
    } else {
      lo = resolve(rangePart);
      hi = stepPart !== undefined ? max : lo;
    }
    if (lo < min || hi > max || lo > hi) {
      throw new Error(
        `${label} value out of range (${min}-${max}) in cron expression: '${part}'.`,
      );
    }
    for (let v = lo; v <= hi; v += step) values.add(v);
  }
  if (values.size === 0) {
    throw new Error(`Cron ${label} field matches nothing: '${raw}'.`);
  }
  return values;
}

export function parseCron(expression: string): ParsedCron {
  const expr = String(expression || '').trim().replace(/\s+/g, ' ');
  const fields = expr.split(' ');
  if (fields.length !== 5) {
    throw new Error(
      'Cron expression must have 5 fields: minute hour day-of-month month day-of-week (for example "0 2 * * *" for 02:00 Africa/Addis_Ababa daily).',
    );
  }
  const [minute, hour, dom, month, dow] = fields;
  const daysOfWeekRaw = parseField(dow, 0, 7, DOW_NAMES, 'day-of-week');
  const daysOfWeek = new Set<number>();
  for (const d of daysOfWeekRaw) daysOfWeek.add(d === 7 ? 0 : d);
  return {
    expression: expr,
    minutes: parseField(minute, 0, 59, undefined, 'minute'),
    hours: parseField(hour, 0, 23, undefined, 'hour'),
    daysOfMonth: parseField(dom, 1, 31, undefined, 'day-of-month'),
    months: parseField(month, 1, 12, MONTH_NAMES, 'month'),
    daysOfWeek,
    domRestricted: dom !== '*',
    dowRestricted: dow !== '*',
  };
}

export function isValidCron(expression: string): boolean {
  try {
    parseCron(expression);
    return true;
  } catch {
    return false;
  }
}

/**
 * Next fire time strictly after `from`, interpreting the expression in
 * Africa/Addis_Ababa (UTC+3). Returns null if nothing matches within
 * ~5 years (e.g. "0 0 31 2 *").
 */
export function nextCronRun(
  expression: string | ParsedCron,
  from: Date = new Date(),
): Date | null {
  const cron = typeof expression === 'string' ? parseCron(expression) : expression;
  // Work in "EAT wall-clock" space: shift UTC by +3h, match fields against
  // UTC getters, then shift back.
  let t = Math.floor((from.getTime() + EAT_OFFSET_MS) / 60_000) * 60_000 + 60_000;
  const limit = t + 5 * 366 * 24 * 60 * 60_000;
  while (t <= limit) {
    const d = new Date(t);
    if (!cron.months.has(d.getUTCMonth() + 1)) {
      // Jump to the first minute of next month.
      t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
      continue;
    }
    const domMatch = cron.daysOfMonth.has(d.getUTCDate());
    const dowMatch = cron.daysOfWeek.has(d.getUTCDay());
    const dayMatch =
      cron.domRestricted && cron.dowRestricted
        ? domMatch || dowMatch
        : domMatch && dowMatch;
    if (!dayMatch) {
      t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
      continue;
    }
    if (!cron.hours.has(d.getUTCHours())) {
      t = Date.UTC(
        d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours() + 1,
      );
      continue;
    }
    if (!cron.minutes.has(d.getUTCMinutes())) {
      t += 60_000;
      continue;
    }
    return new Date(t - EAT_OFFSET_MS);
  }
  return null;
}
