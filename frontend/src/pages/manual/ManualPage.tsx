/**
 * /manual — ручные наблюдения (spec §4.7): звонки, письма, визиты для площадок без онлайн-данных.
 *
 * Layout: on ≥1024 px the list sits on the left and the form in a card on the right;
 * below that the form opens in a bottom sheet from the header button. "Записать" / "Добавить"
 * buttons next to a facility open the same form in a sheet with that facility preselected.
 */
import { ClipboardPen, FilterX, Plus } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useAnalyticsSummary, useManualObservations, useOverview } from '@/api/hooks'
import { MANUAL_METHODS, type ManualMethod, type ManualObservation } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent } from '@/components/ui/dialog'
import { FilterBar, FilterField, Section } from '@/components/ui/layout'
import { MultiSelect } from '@/components/ui/multi-select'
import { QueryState } from '@/components/ui/query-state'
import { DataSparseNotice, EmptyState, ErrorState } from '@/components/ui/states'
import { ManualObservationForm } from '@/features/manual/ManualObservationForm'
import { formatCount, osloDateKey } from '@/lib/format'
import { useNow } from '@/lib/hooks'
import { DISTRICT_LABELS, DISTRICT_ORDER, MANUAL_METHOD_LABELS } from '@/lib/i18n'

import { CheckSuggestions, CheckSuggestionsSkeleton } from './CheckSuggestions'
import {
  EMPTY_MANUAL_FILTERS,
  facilitiesNeedingCheck,
  filterObservations,
  groupObservationsByFacility,
  parseManualFilters,
  writeManualFilters,
  type ManualFilters,
} from './manual-model'
import { METHOD_ICON, ObservationList, ObservationListSkeleton } from './ObservationList'

/** The backend maximum; manual observations are low-volume, so one page covers the history. */
const LIST_LIMIT = 1000
const FORM_DESCRIPTION = 'Звонок, письмо, визит или данные с сайта — всё, что не видно автоматическому сбору.'

interface SheetState {
  open: boolean
  facilityKey?: string
  /** Remounts the form so a new preselected facility takes effect. */
  nonce: number
}

function useManualFilters() {
  const [params, setParams] = useSearchParams()
  const filters = useMemo(() => parseManualFilters(params), [params])
  const update = useCallback(
    (patch: Partial<ManualFilters>) => setParams((prev) => writeManualFilters(prev, patch), { replace: true }),
    [setParams],
  )
  return { filters, update }
}

export default function ManualPage() {
  const now = useNow(60_000)
  const todayKey = osloDateKey(now)
  const { filters, update } = useManualFilters()
  const [sheet, setSheet] = useState<SheetState>({ open: false, nonce: 0 })
  const [recentId, setRecentId] = useState<number | null>(null)

  const overview = useOverview()
  const summary = useAnalyticsSummary()
  const all = useManualObservations({ limit: LIST_LIMIT })
  const knownDistricts = overview.data?.districts
  const districtParam = knownDistricts
    ? filters.districts.filter((d) => knownDistricts.some((k) => k.key === d))
    : filters.districts
  const list = useManualObservations(
    districtParam.length ? { district: districtParam, limit: LIST_LIMIT } : { limit: LIST_LIMIT },
  )

  const facilityDistricts = useMemo(() => {
    const map = new Map<string, string>()
    for (const d of overview.data?.districts ?? []) for (const f of d.facilities) map.set(f.key, d.key)
    return map
  }, [overview.data])
  const districtNames = useMemo(
    () => new Map((overview.data?.districts ?? []).map((d) => [d.key, d.name_ru] as const)),
    [overview.data],
  )
  const facilityNames = useMemo(() => {
    const map = new Map<string, string>()
    for (const d of overview.data?.districts ?? []) for (const f of d.facilities) map.set(f.key, f.name)
    return map
  }, [overview.data])

  const visible = useMemo(
    () => filterObservations(list.data?.items ?? [], filters),
    [list.data, filters],
  )
  const groups = useMemo(() => groupObservationsByFacility(visible, facilityDistricts), [visible, facilityDistricts])
  const candidates = useMemo(
    () => (overview.data ? facilitiesNeedingCheck(overview.data, summary.data, all.data?.items ?? [], todayKey) : []),
    [overview.data, summary.data, all.data, todayKey],
  )

  const activeCount =
    Number(filters.districts.length > 0) + Number(filters.methods.length > 0) + Number(filters.facilities.length > 0)
  const reset = () => update(EMPTY_MANUAL_FILTERS)

  const openForm = (facilityKey?: string) => setSheet((s) => ({ open: true, facilityKey, nonce: s.nonce + 1 }))
  const closeForm = () => setSheet((s) => ({ ...s, open: false }))
  const onSaved = (observation: ManualObservation) => {
    setRecentId(observation.id)
    closeForm()
  }
  const startFirst = () => openForm()

  const districtOptions = (
    overview.data?.districts
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((d) => ({ value: d.key, label: d.name_ru })) ??
    DISTRICT_ORDER.map((k) => ({ value: k as string, label: DISTRICT_LABELS[k] }))
  )
  // Facilities for the filter: every facility of the overview, plus keys from the URL (e.g. a link from a
  // facility page) so a selected value never disappears while the overview loads.
  const facilityOptions = useMemo(() => {
    const options = (overview.data?.districts ?? [])
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order)
      .flatMap((d) => d.facilities.map((f) => ({ value: f.key, label: f.name })))
    for (const key of filters.facilities) {
      if (!options.some((o) => o.value === key)) options.push({ value: key, label: facilityNames.get(key) ?? key })
    }
    return options
  }, [overview.data, filters.facilities, facilityNames])
  const methodOptions = MANUAL_METHODS.map((m) => {
    const Icon = METHOD_ICON[m]
    return { value: m, label: MANUAL_METHOD_LABELS[m], icon: <Icon className="size-4 text-fg-3" aria-hidden /> }
  })

  const total = list.data?.total ?? 0
  const loaded = list.data?.items.length ?? 0
  const listSummary =
    list.data && visible.length > 0
      ? `${formatCount(visible.length, ['наблюдение', 'наблюдения', 'наблюдений'])} · ${formatCount(groups.length, ['площадка', 'площадки', 'площадок'])}`
      : null

  return (
    <div className="space-y-6">
      {/* One entry point, one form. The form used to be permanently expanded in a ~1000px right
          column, squeezing the observation log — the best thing on this page — into 680px, while
          seven «+ Записать» / «+ Добавить» buttons all pointed at that one non-sticky form: pressing
          «Записать» on a facility near the bottom scrolled you away from the form you just targeted.
          Every one of them now opens the sheet, prefilled, over a full-width log. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-[60ch] text-sm leading-6 text-fg-2">{FORM_DESCRIPTION}</p>
        <Button variant="primary" onClick={() => openForm()} className="w-full shrink-0 sm:w-auto">
          <Plus aria-hidden />
          Новое наблюдение
        </Button>
      </div>

      <div className="grid items-start gap-8">
        <div className="min-w-0 space-y-8">
          <Section
            title="Где нужна ручная проверка"
            description="Сайты этих площадок не показывают свободные боксы — наличие можно узнать только звонком или визитом."
          >
            {/* wait for the summary and the observation history too, so rows do not reshuffle */}
            {overview.data && !summary.isPending && !all.isPending ? (
              <CheckSuggestions
                candidates={candidates}
                todayKey={todayKey}
                onAdd={openForm}
                historyUnavailable={all.isError && !all.data}
              />
            ) : overview.isError ? (
              <div className="rounded-xl border border-line bg-surface">
                <ErrorState
                  compact
                  error={overview.error}
                  onRetry={() => void overview.refetch()}
                  retrying={overview.isFetching}
                />
              </div>
            ) : (
              <CheckSuggestionsSkeleton />
            )}
          </Section>

          <Section title="Наблюдения" description="По площадкам, свежие сверху.">
            <FilterBar activeCount={activeCount} onReset={reset} summary={listSummary}>
              <FilterField label="Район">
                <MultiSelect
                  aria-label="Район"
                  allLabel="Все районы"
                  size="sm"
                  value={filters.districts}
                  options={districtOptions}
                  onValueChange={(districts) => update({ districts })}
                />
              </FilterField>
              <FilterField label="Площадка">
                <MultiSelect
                  aria-label="Площадка"
                  allLabel="Все площадки"
                  size="sm"
                  value={filters.facilities}
                  options={facilityOptions}
                  onValueChange={(facilities) => update({ facilities })}
                />
              </FilterField>
              <FilterField label="Способ">
                <MultiSelect<ManualMethod>
                  aria-label="Способ"
                  allLabel="Все способы"
                  size="sm"
                  value={filters.methods}
                  options={methodOptions}
                  onValueChange={(methods) => update({ methods })}
                />
              </FilterField>
            </FilterBar>

            <QueryState
              query={list}
              skeleton={<ObservationListSkeleton />}
              isEmpty={(d) => filterObservations(d.items, filters).length === 0}
              empty={
                activeCount > 0 ? (
                  <EmptyState
                    icon={FilterX}
                    title="Нет наблюдений по выбранным фильтрам"
                    description="Попробуйте другой район, площадку или способ."
                    action={
                      <Button variant="secondary" size="sm" onClick={reset}>
                        Сбросить фильтры
                      </Button>
                    }
                  />
                ) : (
                  <div className="rounded-xl border border-dashed border-line-strong">
                    <EmptyState
                      icon={ClipboardPen}
                      title="Наблюдений пока нет"
                      description="Позвоните или зайдите на площадку из списка выше и запишите, что узнали: какие размеры свободны, цены, есть ли лист ожидания."
                      action={
                        <Button variant="secondary" size="sm" onClick={startFirst}>
                          <Plus aria-hidden />
                          Записать первое наблюдение
                        </Button>
                      }
                    />
                  </div>
                )
              }
            >
              {(_, { stale }) => (
                <div className="space-y-4">
                  <ObservationList
                    groups={groups}
                    districtNames={districtNames}
                    todayKey={todayKey}
                    recentId={recentId}
                    onAdd={openForm}
                    stale={stale}
                  />
                  {activeCount === 0 && visible.length < 3 && (
                    <DataSparseNotice variant="inline">
                      Наблюдений пока мало. Записывайте каждый звонок или визит — со временем здесь будет видно, как
                      меняется наличие там, где сайт его не показывает.
                    </DataSparseNotice>
                  )}
                  {total > loaded && (
                    <p className="num text-[13px] text-fg-3">
                      Показаны последние {formatCount(loaded, ['наблюдение', 'наблюдения', 'наблюдений'])} из {total}.
                    </p>
                  )}
                </div>
              )}
            </QueryState>
          </Section>
        </div>

      </div>

      <Sheet open={sheet.open} onOpenChange={(open) => (open ? undefined : closeForm())}>
        <SheetContent
          title="Новое наблюдение"
          description={sheet.facilityKey ? (facilityNames.get(sheet.facilityKey) ?? sheet.facilityKey) : FORM_DESCRIPTION}
          width="36rem"
        >
          <ManualObservationForm
            key={sheet.nonce}
            facilityKey={sheet.facilityKey}
            onSuccess={onSaved}
            onCancel={closeForm}
          />
        </SheetContent>
      </Sheet>
    </div>
  )
}
