/**
 * Data caveats for a facility (spec §4.3 "data-caveat callout from facility notes").
 *
 * Registry notes are short technical English written while researching each source
 * (e.g. "status set manually", "sold-out sizes disappear from the API"). The owner reads Russian,
 * so we recognise the known patterns, combine them with structural facts (no source, catalogue
 * hint, published availability, stale or anomalous snapshot) and return Russian callouts.
 * The original note is still shown verbatim in "О площадке".
 */
import type { Facility } from '@/api/types'
import { formatDateLong, formatRelative, hoursSince } from '@/lib/format'

import { summarizeListings } from './listings'

export interface Caveat {
  id: string
  tone: 'info' | 'warning'
  title: string
  text: string
}

/** Hours without a new snapshot after which the data is called stale. */
export const STALE_AFTER_HOURS = 24

export function facilityCaveats(facility: Facility, now: Date = new Date()): Caveat[] {
  const notes = facility.notes ?? ''
  const snap = facility.latest_snapshot
  const listings = summarizeListings(facility.listings)
  const out: Caveat[] = []

  // --- collection health -------------------------------------------------------------------
  if (snap?.anomaly && !snap.anomaly.accepted) {
    out.push({
      id: 'anomaly',
      tone: 'warning',
      title: 'Последний снимок выглядит необычно',
      text: `Сбор отметил аномалию (${snap.anomaly.reason}) — цифры могут быть неполными.`,
    })
  }
  if (facility.source_key && snap) {
    const age = hoursSince(snap.observed_at, now)
    if (age != null && age > STALE_AFTER_HOURS) {
      out.push({
        id: 'stale',
        tone: 'warning',
        title: 'Данные давно не обновлялись',
        text: `Последний снимок — ${formatRelative(snap.observed_at, now)}. Проверьте раздел «Сбор данных».`,
      })
    }
  }
  if (facility.source_key && !snap) {
    out.push({
      id: 'no-snapshot',
      tone: 'info',
      title: 'Данных ещё нет',
      text: 'Источник подключён, но успешных снимков пока не было.',
    })
  }
  if (!facility.source_key) {
    out.push({
      id: 'manual-only',
      tone: 'info',
      title: 'Только ручные наблюдения',
      text: 'Автоматического сбора нет: сведения появляются из звонков, писем и визитов.',
    })
  }

  // --- how the source behaves --------------------------------------------------------------
  if (/status (?:is )?set manually|manual(?:ly)? (?:set )?status/i.test(notes)) {
    out.push({
      id: 'manual-status',
      tone: 'warning',
      title: 'Статус ставит владелец вручную',
      text: 'Сайт может показывать «свободно» или «занято» с задержкой — перед выводами лучше уточнить звонком.',
    })
  }
  const frozen = /frozen(?: since (\d{4}-\d{2}-\d{2}))?/i.exec(notes)
  if (frozen) {
    out.push({
      id: 'frozen',
      tone: 'warning',
      title: frozen[1] ? `Текст на сайте не менялся с ${formatDateLong(frozen[1])}` : 'Текст на сайте давно не менялся',
      text: 'Статус на сайте не отражает текущую занятость.',
    })
  }
  const noPrices = /no prices/i.test(notes) || (listings.present > 0 && listings.priced === 0)
  if ((listings.present > 0 && !listings.exposesAvailability) || /no availability/i.test(notes)) {
    out.push({
      id: 'no-availability',
      tone: 'info',
      title: 'Сайт не показывает доступность',
      text: noPrices
        ? 'Видны только размеры, цены не публикуются. Занятость и цены узнаём вручную.'
        : 'Видны только размеры и цены. Занятость узнаём вручную.',
    })
  }
  if (facility.complete_catalog_hint === false || /disappear|free units only/i.test(notes)) {
    out.push({
      id: 'disappearing',
      tone: 'info',
      title: 'Занятые размеры исчезают с сайта',
      text: 'Если позиция пропала, её, скорее всего, сдали. «Всё занято» видно только по отсутствию позиций.',
    })
  }
  if (/fill-up phase|unfinished units/i.test(notes)) {
    out.push({
      id: 'fill-up',
      tone: 'info',
      title: 'Площадка заполняется',
      text: 'Открылась недавно: даты «освобождается» могут относиться к ещё не готовым боксам.',
    })
  }
  if (/"fra" price|"from" price|from[- ]price only/i.test(notes)) {
    out.push({
      id: 'from-price',
      tone: 'info',
      title: 'На сайте только цена «от»',
      text: 'Указана минимальная цена; реальные цены по размерам могут быть выше.',
    })
  }
  if (/coordinates[^.]*approximate|approximate[^.]*coordinates/i.test(notes)) {
    out.push({
      id: 'approx-location',
      tone: 'info',
      title: 'Координаты приблизительные',
      text: 'Точка на карте взята из объявления и может быть неточной.',
    })
  }
  if (/unverified/i.test(notes)) {
    out.push({
      id: 'unverified',
      tone: 'info',
      title: 'Часть сведений не подтверждена',
      text: 'Дата открытия или вместимость взяты из косвенных источников.',
    })
  }

  // warnings first, stable otherwise
  return [...out.filter((c) => c.tone === 'warning'), ...out.filter((c) => c.tone !== 'warning')]
}
