/**
 * Russian labels for API enums. Norwegian proper names (facilities, operators, units, promo texts)
 * are never translated. For human event sentences use describeEvent() from ./event-text.
 */
import type {
  Category,
  EventGroup,
  EventType,
  FacilityState,
  ListingStatus,
  ManualMethod,
  RunStatus,
  RunTrigger,
  Severity,
} from '@/api/types'

/** Visual tone shared by badges, markers and chart marks (maps to the status colour tokens). */
export type StatusTone = 'available' | 'soldout' | 'reserve' | 'unknown' | 'waitlist'
/** Tone for technical states (runs, health, severities). */
export type SignalTone = 'success' | 'warning' | 'danger' | 'neutral' | 'info'

// ---------------------------------------------------------------------------------------------
// Listing status
// ---------------------------------------------------------------------------------------------

export const LISTING_STATUS_LABELS: Record<ListingStatus, string> = {
  available: 'Свободно',
  rented: 'Сдано',
  reserve_from: 'Освобождается',
  waitlist: 'Лист ожидания',
  listed: 'Без статуса',
  unknown: 'Нет данных',
}

/** Longer explanation for tooltips. */
export const LISTING_STATUS_HINTS: Record<ListingStatus, string> = {
  available: 'Можно арендовать сейчас',
  rented: 'Занято, свободных нет',
  reserve_from: 'Сейчас занято, освободится к указанной дате',
  waitlist: 'Занято, оператор ведёт лист ожидания',
  listed: 'Есть в каталоге, но источник не показывает доступность',
  unknown: 'Источник не сообщает статус',
}

export const LISTING_STATUS_TONE: Record<ListingStatus, StatusTone> = {
  available: 'available',
  rented: 'soldout',
  reserve_from: 'reserve',
  waitlist: 'waitlist',
  listed: 'unknown',
  unknown: 'unknown',
}

export function listingStatusLabel(status: string | null | undefined): string {
  return (status && LISTING_STATUS_LABELS[status as ListingStatus]) || LISTING_STATUS_LABELS.unknown
}

export function listingStatusTone(status: string | null | undefined): StatusTone {
  return (status && LISTING_STATUS_TONE[status as ListingStatus]) || 'unknown'
}

// ---------------------------------------------------------------------------------------------
// Facility state (derived)
// ---------------------------------------------------------------------------------------------

export const FACILITY_STATE_LABELS: Record<FacilityState, string> = {
  available: 'Есть свободные',
  soldout: 'Всё занято',
  unknown: 'Нет точных данных',
}

export const FACILITY_STATE_TONE: Record<FacilityState, StatusTone> = {
  available: 'available',
  soldout: 'soldout',
  unknown: 'unknown',
}

// ---------------------------------------------------------------------------------------------
// Categories / districts
// ---------------------------------------------------------------------------------------------

export const CATEGORY_LABELS: Record<Category, string> = {
  indoor_heated: 'Отапливаемый',
  indoor_unheated: 'Неотапливаемый',
  container: 'Контейнер',
  drive_in: 'С заездом',
  parking: 'Парковка',
  other: 'Другое',
}

export function categoryLabel(category: string | null | undefined): string {
  return (category && CATEGORY_LABELS[category as Category]) || CATEGORY_LABELS.other
}

/** Fallback names; prefer `name_ru` from /api/districts or /api/overview. */
export const DISTRICT_LABELS: Record<string, string> = {
  districts_1: 'districts_1',
  district_two: 'districts_2',
  districts_3: 'districts_3',
  fictional_0: 'districts_4',
}

export const DISTRICT_ORDER = ['districts_1', 'district_two', 'districts_3', 'fictional_0'] as const

export function districtLabel(key: string | null | undefined): string {
  return (key && DISTRICT_LABELS[key]) || key || '—'
}

// ---------------------------------------------------------------------------------------------
// Severity
// ---------------------------------------------------------------------------------------------

export const SEVERITY_LABELS: Record<Severity, string> = {
  major: 'Важное',
  minor: 'Заметное',
  info: 'Служебное',
}

export const SEVERITY_TONE: Record<Severity, SignalTone> = {
  major: 'warning',
  minor: 'info',
  info: 'neutral',
}

// ---------------------------------------------------------------------------------------------
// Event types and groups
// ---------------------------------------------------------------------------------------------

export const EVENT_TYPE_LABELS: Record<EventType, string> = {
  baseline: 'Начало наблюдения',
  listing_appeared: 'Появилась позиция',
  listing_absent: 'Пропала с сайта',
  listing_gone_confirmed: 'Сдано или снято',
  listing_returned: 'Вернулась на сайт',
  became_available: 'Освободилось',
  became_unavailable: 'Сдано',
  count_changed: 'Изменилось число свободных',
  status_changed: 'Изменился статус',
  available_from_changed: 'Изменилась дата освобождения',
  price_changed: 'Изменилась цена',
  promo_started: 'Началась акция',
  promo_ended: 'Акция закончилась',
  promo_changed: 'Акция изменилась',
  capacity_changed: 'Изменилась вместимость',
}

export const EVENT_GROUP_LABELS: Record<EventGroup, string> = {
  availability: 'Доступность',
  prices: 'Цены',
  promos: 'Акции',
  catalog: 'Каталог',
  service: 'Служебные',
}

/**
 * Type → group (spec §4 events filter: доступность / цены / акции / каталог / служебные).
 * Identical to backend analytics EVENT_TYPE_GROUPS so filter results agree with
 * AnalyticsSummary.events_7d.by_group. Catalogue events can still be demand signals
 * (a unit gone from an incomplete catalogue = rented): use describeEvent(e).direction for that.
 */
export const EVENT_TYPE_GROUP: Record<EventType, EventGroup> = {
  became_available: 'availability',
  became_unavailable: 'availability',
  count_changed: 'availability',
  status_changed: 'availability',
  available_from_changed: 'availability',
  price_changed: 'prices',
  promo_started: 'promos',
  promo_ended: 'promos',
  promo_changed: 'promos',
  listing_appeared: 'catalog',
  listing_absent: 'catalog',
  listing_returned: 'catalog',
  listing_gone_confirmed: 'catalog',
  capacity_changed: 'catalog',
  baseline: 'service',
}

export const EVENT_GROUPS: readonly EventGroup[] = ['availability', 'prices', 'promos', 'catalog', 'service']

/** Event types of a group, e.g. for `useEvents({ type: eventTypesOfGroup('prices') })`. */
export function eventTypesOfGroup(group: EventGroup): EventType[] {
  return (Object.keys(EVENT_TYPE_GROUP) as EventType[]).filter((t) => EVENT_TYPE_GROUP[t] === group)
}

// ---------------------------------------------------------------------------------------------
// Runs / sources / health
// ---------------------------------------------------------------------------------------------

export const RUN_STATUS_LABELS: Record<RunStatus, string> = {
  running: 'Выполняется',
  ok: 'Успешно',
  partial: 'Частично',
  anomaly: 'Аномалия',
  blocked: 'Заблокирован',
  failed: 'Ошибка',
}

export const RUN_STATUS_TONE: Record<RunStatus, SignalTone> = {
  running: 'info',
  ok: 'success',
  partial: 'warning',
  anomaly: 'warning',
  blocked: 'danger',
  failed: 'danger',
}

export function runStatusLabel(status: string | null | undefined): string {
  return (status && RUN_STATUS_LABELS[status as RunStatus]) || 'Не запускался'
}

export function runStatusTone(status: string | null | undefined): SignalTone {
  return (status && RUN_STATUS_TONE[status as RunStatus]) || 'neutral'
}

export const RUN_TRIGGER_LABELS: Record<RunTrigger, string> = {
  schedule: 'По расписанию',
  manual: 'Вручную',
  cli: 'Из консоли',
}

export const HEALTH_LABELS: Record<'ok' | 'degraded' | 'error', string> = {
  ok: 'Сбор работает',
  degraded: 'Сбор с перебоями',
  error: 'Сервер недоступен',
}

export const HEALTH_TONE: Record<'ok' | 'degraded' | 'error', SignalTone> = {
  ok: 'success',
  degraded: 'warning',
  error: 'danger',
}

// ---------------------------------------------------------------------------------------------
// Manual observations
// ---------------------------------------------------------------------------------------------

export const MANUAL_METHOD_LABELS: Record<ManualMethod, string> = {
  call: 'Звонок',
  email: 'Email',
  visit: 'Визит',
  web: 'Сайт',
  other: 'Другое',
}

// ---------------------------------------------------------------------------------------------
// Adapters (collection page)
// ---------------------------------------------------------------------------------------------

export const ADAPTER_LABELS: Record<string, string> = {
  fake: 'Демонстрационные данные',
  source_a: 'Каталог и бронирования',
  source_b: 'Таблица цен',
  source_c: 'Помещения по объектам',
  source_d: 'Товары и наличие',
  source_e: 'Карточки помещений',
  source_f: 'Статус бронирования',
  source_g: 'Отслеживание страницы',
  source_h: 'Выбор площади',
}
