/**
 * ru-RU formatters. All dates are rendered in UTC regardless of the viewer's time zone.
 *
 * Output uses non-breaking spaces (U+00A0) as thousands separators and before units so values
 * never wrap: formatNok(1390) === "1 390 kr" (with U+00A0). Missing values render as EMPTY ("—").
 */

export const OSLO_TZ = 'Europe/Oslo'
export const EMPTY = '—'
const NBSP = '\u00A0'
const MINUS = '\u2212'

type Maybe<T> = T | null | undefined
type DateInput = Date | string | number

const isNum = (v: Maybe<number>): v is number => typeof v === 'number' && Number.isFinite(v)

const numberFormats = new Map<string, Intl.NumberFormat>()
function nf(minFrac: number, maxFrac: number): Intl.NumberFormat {
  const key = `${minFrac}:${maxFrac}`
  let f = numberFormats.get(key)
  if (!f) {
    f = new Intl.NumberFormat('ru-RU', {
      minimumFractionDigits: minFrac,
      maximumFractionDigits: maxFrac,
      useGrouping: true,
    })
    numberFormats.set(key, f)
  }
  return f
}

/** Group separator is always NBSP (ru-RU may emit U+202F), minus sign is a true minus. */
function clean(s: string): string {
  return s.replace(/[\u00A0\u202F\u2009 ]/g, NBSP).replace(/-/g, MINUS)
}

// ---------------------------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------------------------

/** 1390 → "1 390"; 4.5 → "4,5" (maxFractionDigits default 1). */
export function formatNumber(value: Maybe<number>, maxFractionDigits = 1, minFractionDigits = 0): string {
  if (!isNum(value)) return EMPTY
  return clean(nf(minFractionDigits, maxFractionDigits).format(value))
}

/** Integer with grouping: 12345 → "12 345". */
export function formatInt(value: Maybe<number>): string {
  if (!isNum(value)) return EMPTY
  return clean(nf(0, 0).format(Math.round(value)))
}

/** Compact for axis ticks: 1200 → "1,2 тыс.", 950 → "950". */
export function formatCompact(value: Maybe<number>): string {
  if (!isNum(value)) return EMPTY
  const abs = Math.abs(value)
  if (abs >= 1_000_000) return `${formatNumber(value / 1_000_000, 1)}${NBSP}млн`
  if (abs >= 10_000) return `${formatNumber(value / 1000, 0)}${NBSP}тыс.`
  return formatNumber(value, abs < 10 ? 1 : 0)
}

/** NOK per month: 1390 → "1 390 kr". */
export function formatNok(value: Maybe<number>): string {
  if (!isNum(value)) return EMPTY
  return `${formatInt(value)}${NBSP}kr`
}

/** NOK per m²: 150.4 → "150 kr/м²". */
export function formatNokPerM2(value: Maybe<number>): string {
  if (!isNum(value)) return EMPTY
  return `${formatInt(value)}${NBSP}kr/м²`
}

/** Area: 4.5 → "4,5 м²", 6 → "6 м²", 13.85 → "13,9 м²". */
export function formatM2(value: Maybe<number>, maxFractionDigits = 1): string {
  if (!isNum(value)) return EMPTY
  return `${formatNumber(value, maxFractionDigits)}${NBSP}м²`
}

/** Volume: 8.6 → "8,6 м³". */
export function formatM3(value: Maybe<number>): string {
  if (!isNum(value)) return EMPTY
  return `${formatNumber(value, 1)}${NBSP}м³`
}

export interface PercentOptions {
  /** Input is a ratio (0.25 → "25 %") instead of a percent value (0.7 → "0,7 %"). */
  ratio?: boolean
  /** Always show the sign: "+0,7 %". */
  signed?: boolean
  maxFractionDigits?: number
}

/** 0.7 → "0,7 %"; with signed: "+0,7 %"; ratio 0.25 → "25 %". */
export function formatPercent(value: Maybe<number>, options: PercentOptions = {}): string {
  if (!isNum(value)) return EMPTY
  const { ratio = false, signed = false } = options
  const pct = ratio ? value * 100 : value
  const digits = options.maxFractionDigits ?? (Math.abs(pct) < 10 ? 1 : 0)
  const body = formatNumber(Math.abs(pct), digits)
  const sign = pct > 0 && signed ? '+' : pct < 0 ? MINUS : ''
  return `${sign}${body}${NBSP}%`
}

/** Signed integer delta: 2 → "+2", -3 → "−3", 0 → "0". */
export function formatDelta(value: Maybe<number>, maxFractionDigits = 0): string {
  if (!isNum(value)) return EMPTY
  const body = formatNumber(Math.abs(value), maxFractionDigits)
  if (value > 0) return `+${body}`
  if (value < 0) return `${MINUS}${body}`
  return body
}

/** Russian plural: pluralRu(5, ['бокс', 'бокса', 'боксов']) → "боксов". */
export function pluralRu(n: number, forms: readonly [one: string, few: string, many: string]): string {
  const abs = Math.abs(Math.trunc(n))
  const mod10 = abs % 10
  const mod100 = abs % 100
  if (mod10 === 1 && mod100 !== 11) return forms[0]
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1]
  return forms[2]
}

/** "5 боксов" */
export function formatCount(n: Maybe<number>, forms: readonly [string, string, string]): string {
  if (!isNum(n)) return EMPTY
  return `${formatInt(n)}${NBSP}${pluralRu(n, forms)}`
}

/** Bytes: 1536 → "1,5 КБ". */
export function formatBytes(bytes: Maybe<number>): string {
  if (!isNum(bytes)) return EMPTY
  if (bytes < 1024) return `${formatInt(bytes)}${NBSP}Б`
  if (bytes < 1024 ** 2) return `${formatNumber(bytes / 1024, 1)}${NBSP}КБ`
  return `${formatNumber(bytes / 1024 ** 2, 1)}${NBSP}МБ`
}

/** Seconds: 0.73 → "0,7 с", 95 → "1 мин 35 с". */
export function formatDurationSeconds(seconds: Maybe<number>): string {
  if (!isNum(seconds)) return EMPTY
  if (seconds < 60) return `${formatNumber(seconds, seconds < 10 ? 1 : 0)}${NBSP}с`
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds - m * 60)
  return s ? `${m}${NBSP}мин ${s}${NBSP}с` : `${m}${NBSP}мин`
}

/** Minutes interval: 30 → "30 мин", 120 → "2 ч", 90 → "1,5 ч", 10080 → "7 дн". */
export function formatIntervalMinutes(minutes: Maybe<number>): string {
  if (!isNum(minutes)) return EMPTY
  if (minutes < 60) return `${formatInt(minutes)}${NBSP}мин`
  if (minutes < 60 * 24 || minutes % (60 * 24) !== 0) return `${formatNumber(minutes / 60, 1)}${NBSP}ч`
  return `${formatInt(minutes / (60 * 24))}${NBSP}дн`
}

/** Hours: 48 → "48 ч", 2.5 → "2,5 ч", 0.4 → "24 мин". */
export function formatHours(hours: Maybe<number>): string {
  if (!isNum(hours)) return EMPTY
  if (hours < 1) return `${formatInt(hours * 60)}${NBSP}мин`
  return `${formatNumber(hours, hours < 10 ? 1 : 0)}${NBSP}ч`
}

// ---------------------------------------------------------------------------------------------
// Dates (UTC)
// ---------------------------------------------------------------------------------------------

const MONTHS_SHORT = ['янв', 'февр', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сент', 'окт', 'нояб', 'дек'] as const
const MONTHS_GENITIVE = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
] as const
const WEEKDAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'] as const

export interface OsloParts {
  year: number
  /** 1-12 */
  month: number
  day: number
  hour: number
  minute: number
  /** 0 = Sunday */
  weekday: number
}

const partsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: OSLO_TZ,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  weekday: 'short',
  hourCycle: 'h23',
})
const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

/** Parse API values. A bare "YYYY-MM-DD" is a calendar date (noon UTC keeps it on the same Oslo day). */
export function toDate(input: Maybe<DateInput>): Date | null {
  if (input === null || input === undefined || input === '') return null
  if (input instanceof Date) return Number.isNaN(input.getTime()) ? null : input
  if (typeof input === 'number') return new Date(input)
  const s = /^\d{4}-\d{2}-\d{2}$/.test(input) ? `${input}T12:00:00Z` : input
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d
}

export function osloParts(input: DateInput): OsloParts {
  const date = toDate(input) ?? new Date(NaN)
  const parts: Record<string, string> = {}
  for (const p of partsFormatter.formatToParts(date)) parts[p.type] = p.value
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    weekday: WEEKDAY_INDEX[parts.weekday] ?? 0,
  }
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** Oslo calendar date "YYYY-MM-DD" of an instant (for grouping by day and for <input type=date>). */
export function osloDateKey(input: DateInput): string {
  const p = osloParts(input)
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`
}

/** Today in Oslo as "YYYY-MM-DD". */
export function osloToday(now: Date = new Date()): string {
  return osloDateKey(now)
}

/** Whole calendar days between two Oslo date keys (b - a). */
function dayDiff(aKey: string, bKey: string): number {
  const a = Date.parse(`${aKey}T00:00:00Z`)
  const b = Date.parse(`${bKey}T00:00:00Z`)
  return Math.round((b - a) / 86_400_000)
}

/** "14:28" */
export function formatTime(input: Maybe<DateInput>): string {
  const d = toDate(input)
  if (!d) return EMPTY
  const p = osloParts(d)
  return `${pad2(p.hour)}:${pad2(p.minute)}`
}

/** "17 сент" (+ year when not the current year: "17 сент 2025"). */
export function formatDate(input: Maybe<DateInput>, now: Date = new Date()): string {
  const d = toDate(input)
  if (!d) return EMPTY
  const p = osloParts(d)
  const base = `${p.day}${NBSP}${MONTHS_SHORT[p.month - 1]}`
  return p.year === osloParts(now).year ? base : `${base} ${p.year}`
}

/** "17 сент, 14:28" (+ year when not the current year). */
export function formatDateTime(input: Maybe<DateInput>, now: Date = new Date()): string {
  const d = toDate(input)
  if (!d) return EMPTY
  return `${formatDate(d, now)}, ${formatTime(d)}`
}

/** "17 сентября 2026" */
export function formatDateLong(input: Maybe<DateInput>): string {
  const d = toDate(input)
  if (!d) return EMPTY
  const p = osloParts(d)
  return `${p.day} ${MONTHS_GENITIVE[p.month - 1]} ${p.year}`
}

/** "17 сентября" (no year) — for sentences like "История копится с 17 сентября". */
export function formatDayMonth(input: Maybe<DateInput>): string {
  const d = toDate(input)
  if (!d) return EMPTY
  const p = osloParts(d)
  return `${p.day} ${MONTHS_GENITIVE[p.month - 1]}`
}

/** Day group heading: "Сегодня", "Вчера", "Понедельник, 14 сентября", "3 августа 2025". */
export function formatDayHeading(input: Maybe<DateInput>, now: Date = new Date()): string {
  const d = toDate(input)
  if (!d) return EMPTY
  const diff = dayDiff(osloDateKey(d), osloDateKey(now))
  if (diff === 0) return 'Сегодня'
  if (diff === 1) return 'Вчера'
  const p = osloParts(d)
  if (p.year !== osloParts(now).year) return formatDateLong(d)
  if (diff > 1 && diff < 7) {
    const wd = WEEKDAYS[p.weekday]
    return `${wd.charAt(0).toUpperCase()}${wd.slice(1)}, ${p.day} ${MONTHS_GENITIVE[p.month - 1]}`
  }
  return `${p.day} ${MONTHS_GENITIVE[p.month - 1]}`
}

/** Axis tick for time charts: "17 сент" for day buckets, "14:00" when showTime. */
export function formatAxisDate(input: Maybe<DateInput>, showTime = false): string {
  return showTime ? formatTime(input) : formatDate(input)
}

/**
 * Relative time in the past: "только что", "12 мин назад", "3 ч назад", "вчера, 14:28", "17 сент, 14:28".
 * Future instants: "через 5 мин", "через 2 ч", "завтра, 06:00", then absolute.
 */
export function formatRelative(input: Maybe<DateInput>, now: Date = new Date()): string {
  const d = toDate(input)
  if (!d) return EMPTY
  const diffMs = now.getTime() - d.getTime()
  const future = diffMs < 0
  const minutes = Math.floor(Math.abs(diffMs) / 60_000)

  if (!future) {
    if (minutes < 1) return 'только что'
    if (minutes < 60) return `${minutes}${NBSP}мин назад`
    const hours = Math.floor(minutes / 60)
    if (hours < 6 || (hours < 24 && osloDateKey(d) === osloDateKey(now))) return `${hours}${NBSP}ч назад`
    if (dayDiff(osloDateKey(d), osloDateKey(now)) === 1) return `вчера, ${formatTime(d)}`
    return formatDateTime(d, now)
  }
  if (minutes < 1) return 'сейчас'
  if (minutes < 60) return `через ${minutes}${NBSP}мин`
  const hours = Math.floor(minutes / 60)
  if (hours < 6 || (hours < 24 && osloDateKey(d) === osloDateKey(now))) return `через ${hours}${NBSP}ч`
  if (dayDiff(osloDateKey(now), osloDateKey(d)) === 1) return `завтра, ${formatTime(d)}`
  return formatDateTime(d, now)
}

/** Age in whole hours since an instant (null-safe). */
export function hoursSince(input: Maybe<DateInput>, now: Date = new Date()): number | null {
  const d = toDate(input)
  return d ? (now.getTime() - d.getTime()) / 3_600_000 : null
}

/** Days of history between `since` and now (fractional). */
export function daysSince(input: Maybe<DateInput>, now: Date = new Date()): number | null {
  const h = hoursSince(input, now)
  return h === null ? null : h / 24
}
