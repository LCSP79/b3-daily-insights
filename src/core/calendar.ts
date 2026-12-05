/**
 * B3 equities trading calendar (dates are B3 local dates, YYYY-MM-DD).
 *
 * Rules, checked against B3's holiday circulars (2025–2027):
 * - Closed on national holidays that fall on weekdays, plus Carnival Monday
 *   and Tuesday, Good Friday and Corpus Christi (Easter-based).
 * - Closed on 24 Dec and 31 Dec (no trading session).
 * - Ash Wednesday is a trading day (late open at 13:00).
 * - Since 2022, B3 trades on São Paulo city/state holidays (25 Jan, 9 Jul).
 *   Before 2022 it closed on 25 Jan, 9 Jul and 20 Nov (city holiday).
 * - 20 Nov (Consciência Negra) is a national holiday from 2024 (Lei 14.759/2023).
 * Unscheduled closures go in EXTRA_CLOSURES; extra sessions in EXTRA_SESSIONS.
 *
 * Expected weekday closures: 2026 → 14, 2027 → 12 (B3 OC 054/2025, OC 057/2026).
 */

/** Unscheduled full-day closures (add as B3 announces them). */
export const EXTRA_CLOSURES: ReadonlySet<string> = new Set<string>([]);

/** Unusual sessions on dates the rules would treat as closed. */
export const EXTRA_SESSIONS: ReadonlySet<string> = new Set<string>([]);

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function toIso(y: number, m: number, d: number): string {
  return `${y}-${pad(m)}-${pad(d)}`;
}

function parseIso(date: string): { y: number; m: number; d: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`invalid date "${date}"`);
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

/** Work in UTC so the host time zone never shifts a calendar date. */
function utc(date: string): Date {
  const { y, m, d } = parseIso(date);
  return new Date(Date.UTC(y, m - 1, d));
}

function fromUtc(dt: Date): string {
  return toIso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(date: string, days: number): string {
  const dt = utc(date);
  dt.setUTCDate(dt.getUTCDate() + days);
  return fromUtc(dt);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(date: string): number {
  return utc(date).getUTCDay();
}

/** Western (Gregorian) Easter Sunday — anonymous Gregorian algorithm. */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return toIso(year, month, day);
}

export interface Holiday {
  date: string;
  name: string;
}

/** All B3 no-session dates for a year (including ones on weekends). */
export function b3Holidays(year: number): Holiday[] {
  const easter = easterSunday(year);
  const list: Holiday[] = [
    { date: toIso(year, 1, 1), name: "Confraternização Universal" },
    { date: addDays(easter, -48), name: "Carnaval" },
    { date: addDays(easter, -47), name: "Carnaval" },
    { date: addDays(easter, -2), name: "Paixão de Cristo" },
    { date: toIso(year, 4, 21), name: "Tiradentes" },
    { date: toIso(year, 5, 1), name: "Dia do Trabalho" },
    { date: addDays(easter, 60), name: "Corpus Christi" },
    { date: toIso(year, 9, 7), name: "Independência do Brasil" },
    { date: toIso(year, 10, 12), name: "Nossa Senhora Aparecida" },
    { date: toIso(year, 11, 2), name: "Finados" },
    { date: toIso(year, 11, 15), name: "Proclamação da República" },
    { date: toIso(year, 12, 24), name: "Véspera de Natal (sem pregão)" },
    { date: toIso(year, 12, 25), name: "Natal" },
    { date: toIso(year, 12, 31), name: "Último dia do ano (sem pregão)" },
  ];
  if (year >= 2024) {
    list.push({ date: toIso(year, 11, 20), name: "Dia Nacional de Zumbi e da Consciência Negra" });
  }
  if (year < 2022) {
    list.push(
      { date: toIso(year, 1, 25), name: "Aniversário de São Paulo" },
      { date: toIso(year, 7, 9), name: "Revolução Constitucionalista" },
      { date: toIso(year, 11, 20), name: "Consciência Negra (municipal SP)" },
    );
  }
  return list.sort((a, b) => a.date.localeCompare(b.date));
}

const holidayCache = new Map<number, Set<string>>();

function holidaySet(year: number): Set<string> {
  let set = holidayCache.get(year);
  if (!set) {
    set = new Set(b3Holidays(year).map((h) => h.date));
    holidayCache.set(year, set);
  }
  return set;
}

export function isTradingDay(date: string): boolean {
  if (EXTRA_SESSIONS.has(date)) return true;
  if (EXTRA_CLOSURES.has(date)) return false;
  const wd = weekday(date);
  if (wd === 0 || wd === 6) return false;
  return !holidaySet(parseIso(date).y).has(date);
}

/** Last trading day strictly before `date`. */
export function previousTradingDay(date: string): string {
  let d = addDays(date, -1);
  while (!isTradingDay(d)) d = addDays(d, -1);
  return d;
}

/** First trading day strictly after `date`. */
export function nextTradingDay(date: string): string {
  let d = addDays(date, 1);
  while (!isTradingDay(d)) d = addDays(d, 1);
  return d;
}

/** Trading days in [from, to], inclusive. */
export function tradingDaysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (isTradingDay(d)) days.push(d);
  return days;
}

/** Last trading day of a month (YYYY, 1–12). */
export function lastTradingDayOfMonth(year: number, month: number): string {
  const firstNext = month === 12 ? toIso(year + 1, 1, 1) : toIso(year, month + 1, 1);
  return previousTradingDay(firstNext);
}

/** Today's date in a given IANA time zone, as YYYY-MM-DD. */
export function dateInZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export const B3_TIME_ZONE = "America/Sao_Paulo";
export const OWNER_TIME_ZONE = "Australia/Sydney";

/**
 * The B3 session a digest sent at `instant` should cover. If it is a trading
 * day in São Paulo and 19:00 or later there (session closed), that day;
 * otherwise the previous trading day.
 */
export function sessionToReport(instant: Date): string {
  const spDate = dateInZone(instant, B3_TIME_ZONE);
  const spHour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: B3_TIME_ZONE, hour: "2-digit", hour12: false })
      .format(instant)
      .slice(0, 2),
  );
  if (isTradingDay(spDate) && spHour >= 19) return spDate;
  return previousTradingDay(spDate);
}
