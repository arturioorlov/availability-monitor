/**
 * Human Russian sentences for events (spec §4 /events), built from type + old_value/new_value.
 *
 *   describeEvent(e).sentence  → "Освободился бокс 6 м² — facilities_2"
 *   describeEvent(e).text      → "Освободился бокс 6 м²"            (no facility; for facility pages)
 *
 * Events carry only listing_name / listing_external_id. Pass `listing` (size_m2, name) when you
 * have it (e.g. from facility.listings) for a more precise label.
 */
import type { EventGroup, EventPayload, EventType, StorageEvent } from '@/api/types'

import { EMPTY, formatDate, formatHours, formatInt, formatM2, formatNok, formatPercent, formatDelta } from './format'
import { EVENT_TYPE_GROUP, EVENT_TYPE_LABELS, listingStatusLabel } from './i18n'

/** " → " with a no-break space after the arrow: a narrow row never wraps the new value onto its own line. */
const ARROW = ' \u2192\u00A0'

export type EventDirection = 'freed' | 'taken' | null
export type EventTone = 'available' | 'soldout' | 'reserve' | 'waitlist' | 'unknown' | 'accent' | 'neutral'

export interface EventDescription {
  /** Sentence without the facility name. */
  text: string
  /** Sentence with " — {facility_name}" appended. */
  sentence: string
  /** "#328 2,5 м²", "B-11 1,3 м²", "6 м²" or the raw listing name; null for facility-level events. */
  listingLabel: string | null
  typeLabel: string
  group: EventGroup
  /** Demand signal: a unit was freed or taken. */
  direction: EventDirection
  tone: EventTone
}

export interface ListingContext {
  name?: string | null
  size_m2?: number | null
}

const SIZE_RE = /(\d+(?:[.,]\d+)?)\s*m(?:2|²)/i
const HASH_CODE_RE = /#\s*([\p{L}\p{N}-]+)/u
const BOD_CODE_RE = /\b(?:bod|rom|unit|enhet)\s+([A-Z]{1,2}-?\d+[A-Z]?)\b/i

/** Parse a size from listing names like "Large 6 m2 #130", "Liten (1.5m²)", "Bod B-11 1,3 m2 / 4,6 m3". */
export function parseSizeFromName(name: string | null | undefined): number | null {
  if (!name) return null
  const m = SIZE_RE.exec(name)
  if (!m) return null
  const n = Number(m[1].replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

/** Unit code: "#328", "#C17", "B-11". */
export function parseUnitCode(name: string | null | undefined): string | null {
  if (!name) return null
  const hash = HASH_CODE_RE.exec(name)
  if (hash) return `#${hash[1]}`
  const bod = BOD_CODE_RE.exec(name)
  if (bod) return bod[1].toUpperCase()
  return null
}

/*
 * The tail used to be `\b`, which can NEVER match after «²»/«³»: both are non-word characters, so a
 * word boundary would need a word character on the other side and what follows is a space or the end
 * of the string. The «²|³» alternatives were dead code and every superscript name fell through
 * unstripped — «13,9 m² · Lagercontainer» kept its Latin size right beside the Cyrillic «13,9 м²»
 * column. A negative lookahead expresses the real intent: not followed by more of the token.
 */
const SIZE_TOKENS_RE = /\b\d+(?:[.,]\d+)?\s*m(?:2|3|²|³)(?![\w²³])/gi
const LEADING_SIZE_RE = /^\s*\d+(?:[.,]\d+)?\s*m(?:2|3|²|³)(?![\w²³])/i
const EDGE_SEPARATORS = /^[\s·,–—-]+|[\s·,–—-]+$/g

/**
 * Listing name for display next to a «Размер» column: «Bod B-11 1,3 m2 / 4,6 m3» → «Bod B-11»,
 * «13,9 m² · Lagercontainer, Utemperert» → «Lagercontainer, Utemperert».
 *
 * A size is only redundant when something ELSE still identifies the unit, so it is stripped in
 * exactly two shapes:
 *  - the name carries a unit code — «Bod A-1 5,0 m2 / 16,1 m3», «Container 13.8 m2 #C05»;
 *  - the size is a PREFIX and real text follows it — «1 m² · Locker», «10.0 m2 - districts_1».
 * Everywhere else the size IS the identity and the raw name is returned untouched: «Liten (1.0m²)»,
 * «Liten - 2 m²», «Ekstra stor - 10m²» and «Lagerbod på 5 m2» are one unit type at several sizes.
 */
export function displayListingName(name: string | null | undefined): string {
  if (!name) return ''
  const sizeIsPrefix = LEADING_SIZE_RE.test(name)
  if (!sizeIsPrefix && parseUnitCode(name) == null) return name
  const stripped = name
    .replace(SIZE_TOKENS_RE, ' ')
    .replace(/\s*\/\s*/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s{2,}/g, ' ')
    // Both edges: stripping a prefix leaves «· Lagercontainer…» dangling exactly as stripping a
    // suffix used to leave «Bod B-11 /».
    .replace(EDGE_SEPARATORS, '')
    .trim()
  return stripped.length >= 2 ? stripped : name
}

/** Short listing label: "#328 2,5 м²", "6 м²", or the name as-is. */
export function listingLabel(name: string | null | undefined, sizeM2?: number | null): string | null {
  if (!name && sizeM2 == null) return null
  const size = sizeM2 ?? parseSizeFromName(name)
  const code = parseUnitCode(name)
  const sizeText = size != null ? formatM2(size) : null
  if (code && sizeText) return `${code} ${sizeText}`
  if (sizeText) return sizeText
  if (code) return code
  return name ?? null
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

function payload(v: EventPayload | null | undefined): EventPayload {
  return v && typeof v === 'object' ? v : {}
}

function promoText(p: EventPayload): string | null {
  const text = str(p.promo_text)
  const price = num(p.promo_price_nok)
  if (text && price != null) return `${text} (${formatNok(price)})`
  if (text) return text
  if (price != null) return `спеццена ${formatNok(price)}`
  return null
}

function withLabel(text: string, label: string | null, sep = ' · '): string {
  return label ? `${text}${sep}${label}` : text
}

export function describeEvent(event: StorageEvent, listing?: ListingContext): EventDescription {
  const type = event.type as EventType
  const oldV = payload(event.old_value)
  const newV = payload(event.new_value)
  const label = listingLabel(listing?.name ?? event.listing_name, listing?.size_m2)
  const group: EventGroup = EVENT_TYPE_GROUP[type] ?? 'service'
  const typeLabel = EVENT_TYPE_LABELS[type] ?? event.type
  const box = label ? `бокс ${label}` : 'бокс'

  let text: string
  let direction: EventDirection = null
  let tone: EventTone = 'neutral'

  switch (type) {
    case 'became_available': {
      text = `Освободился ${box}`
      direction = 'freed'
      tone = 'available'
      break
    }
    case 'became_unavailable': {
      const status = str(newV.status)
      text = `Сдан ${box}`
      if (status && status !== 'rented' && status !== 'unknown') text += ` (${listingStatusLabel(status).toLowerCase()})`
      direction = 'taken'
      tone = 'soldout'
      break
    }
    case 'listing_appeared': {
      if (newV.available === true) {
        text = `Освободился ${box}`
        direction = 'freed'
        tone = 'available'
      } else {
        const status = str(newV.status)
        text = label ? `Новая позиция в каталоге: ${label}` : 'Новая позиция в каталоге'
        if (status && status !== 'unknown' && status !== 'listed') text += ` (${listingStatusLabel(status).toLowerCase()})`
        tone = 'accent'
      }
      break
    }
    case 'listing_gone_confirmed': {
      const hours = num(newV.hours_absent)
      const h = hours != null ? `нет ${formatHours(Math.round(hours))}` : null
      if (newV.complete_catalog === true) {
        text = withLabel(h ? `Убран из каталога (${h})` : 'Убран из каталога', label, ': ')
        tone = 'unknown'
      } else {
        text = withLabel(h ? `Сдан (${h})` : 'Сдан или снят с продажи', label, ': ')
        direction = 'taken'
        tone = 'soldout'
      }
      break
    }
    case 'listing_absent': {
      text = withLabel('Пропал с сайта', label, ': ')
      tone = 'unknown'
      break
    }
    case 'listing_returned': {
      const hours = num(newV.hours_absent)
      text = withLabel('Снова на сайте', label, ': ')
      if (hours != null) text += ` (не было ${formatHours(hours)})`
      tone = 'unknown'
      break
    }
    case 'count_changed': {
      const before = num(oldV.available_count)
      const after = num(newV.available_count)
      const delta = num(newV.delta) ?? (before != null && after != null ? after - before : null)
      const what = label ? ` ${label}` : ''
      const change = `${before ?? EMPTY}${ARROW}${after ?? EMPTY}`
      if (before === 0 && after != null && after > 0) {
        text = `Освободились боксы${what}: ${change}`
      } else if (after === 0 && before != null && before > 0) {
        text = `Сданы все свободные боксы${what}: ${change}`
      } else {
        text = `Свободных боксов${what}: ${change}${delta != null ? ` (${formatDelta(delta)})` : ''}`
      }
      if (delta != null && delta > 0) {
        direction = 'freed'
        tone = 'available'
      } else if (delta != null && delta < 0) {
        direction = 'taken'
        tone = 'soldout'
      }
      break
    }
    case 'status_changed': {
      const from = listingStatusLabel(str(oldV.status))
      const to = listingStatusLabel(str(newV.status))
      text = `${label ? `Статус ${label}` : 'Статус'}: ${from} → ${to}`
      if (newV.status === 'available') {
        direction = 'freed'
        tone = 'available'
      } else if (oldV.status === 'available') {
        direction = 'taken'
        tone = 'soldout'
      } else if (newV.status === 'reserve_from') {
        tone = 'reserve'
      } else if (newV.status === 'waitlist') {
        tone = 'waitlist'
      }
      break
    }
    case 'available_from_changed': {
      const from = str(oldV.available_from)
      const to = str(newV.available_from)
      if (!from && to) text = label ? `${label} освободится ${formatDate(to)}` : `Освободится ${formatDate(to)}`
      else if (from && !to) text = withLabel('Дата освобождения снята', label, ': ')
      else text = `Дата освобождения${label ? ` ${label}` : ''}: ${formatDate(from)} → ${formatDate(to)}`
      tone = 'reserve'
      break
    }
    case 'price_changed': {
      const before = num(oldV.price_nok)
      const after = num(newV.price_nok)
      const delta = num(newV.delta) ?? (before != null && after != null ? after - before : null)
      const pct = num(newV.pct) ?? (before && delta != null ? (delta / before) * 100 : null)
      const nums = `${before != null ? formatInt(before) : EMPTY}${ARROW}${formatNok(after)}`
      const pctText = pct != null ? ` (${formatPercent(pct, { signed: true })})` : ''
      text = `${label ? `Цена ${label}:` : 'Цена'} ${nums}${pctText}`
      tone = 'accent'
      break
    }
    case 'promo_started': {
      const promo = promoText(newV)
      text = withLabel(promo ? `Началась акция: ${promo}` : 'Началась акция', label)
      tone = 'accent'
      break
    }
    case 'promo_ended': {
      const promo = promoText(oldV)
      text = withLabel(promo ? `Акция закончилась: ${promo}` : 'Акция закончилась', label)
      tone = 'neutral'
      break
    }
    case 'promo_changed': {
      const before = promoText(oldV)
      const after = promoText(newV)
      text = withLabel(
        before && after ? `Акция изменилась: ${before} → ${after}` : `Акция изменилась: ${after ?? before ?? EMPTY}`,
        label,
      )
      tone = 'accent'
      break
    }
    case 'capacity_changed': {
      const totalBefore = num(oldV.total_count)
      const totalAfter = num(newV.total_count)
      const lbBefore = num(oldV.capacity_lower_bound)
      const lbAfter = num(newV.capacity_lower_bound)
      const parts: string[] = []
      if (totalBefore !== totalAfter) parts.push(`всего ${totalBefore ?? EMPTY} → ${totalAfter ?? EMPTY}`)
      if (lbBefore !== lbAfter) parts.push(`не меньше ${lbBefore ?? EMPTY} → ${lbAfter ?? EMPTY}`)
      text = `${label ? `Вместимость ${label}` : 'Вместимость'}: ${parts.join(', ') || 'изменилась'}`
      break
    }
    case 'baseline': {
      const listings = num(newV.listings)
      const available = num(newV.available)
      text =
        listings != null
          ? `Начало наблюдения: ${formatInt(listings)} поз., свободно ${formatInt(available ?? 0)}`
          : 'Начало наблюдения'
      break
    }
    default: {
      text = withLabel(typeLabel, label, ': ')
    }
  }

  return {
    text,
    sentence: `${text} — ${event.facility_name}`,
    listingLabel: label,
    typeLabel,
    group,
    direction,
    tone,
  }
}

// ---------------------------------------------------------------------------------------------
// Event pairs
// ---------------------------------------------------------------------------------------------

const PAIRED_WITH_COUNT = new Set<string>(['became_available', 'became_unavailable'])

type PairableEvent = Pick<StorageEvent, 'type' | 'listing_id' | 'run_id' | 'detected_at'>

/**
 * A unit type whose free count crosses zero produces both `count_changed` (1 → 0) and
 * `became_unavailable` (or 0 → 1 and `became_available`) for the same listing in the same run.
 * That is one change: keep the count change (it carries the numbers) and drop the `became_*` twin.
 * Use it before rendering timelines or counting freed/taken, so every page agrees with
 * /api/analytics/summary (events_7d.freed/rented skip the same twins). Order is preserved.
 */
export function collapseEventPairs<T extends PairableEvent>(events: readonly T[]): T[] {
  const pairKey = (e: PairableEvent) => `${e.listing_id}|${e.run_id ?? e.detected_at}`
  const counted = new Set(events.filter((e) => e.type === 'count_changed' && e.listing_id != null).map(pairKey))
  if (counted.size === 0) return [...events]
  return events.filter((e) => !(PAIRED_WITH_COUNT.has(e.type) && e.listing_id != null && counted.has(pairKey(e))))
}
