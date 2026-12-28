/**
 * /facilities/:key — one facility (spec §4.3): header with operator, address, website and collection
 * status; data caveats; KPI tiles; availability over time; listings with a history drawer; events
 * timeline; manual observations with an add dialog; registry facts and the original note.
 *
 * Facilities with neither a source nor snapshots (manual-only) show just manual observations and facts.
 *
 * URL state: ?listing=<id> opens the drawer, ?range= and ?metric= drive the availability chart.
 */
import { SearchX } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'

import { isApiError } from '@/api/client'
import { useAnalyticsSummary, useDistricts, useFacility, useSources } from '@/api/hooks'
import type { Facility, Listing } from '@/api/types'
import { usePageTitle } from '@/app/shell/page-title'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { StaleDataNotice } from '@/components/ui/query-state'
import { KpiPanelSkeleton } from '@/components/ui/kpi-panel'
import { ChartSkeleton, Skeleton, SkeletonText, TableSkeleton } from '@/components/ui/skeleton'
import { Callout, EmptyState, ErrorState } from '@/components/ui/states'
import { ManualObservationForm } from '@/features/manual/ManualObservationForm'
import { resolveFacilityState, snapshotState } from '@/lib/facility-state'
import { osloDateKey } from '@/lib/format'
import { useNow, useSearchParamState } from '@/lib/hooks'
import { districtLabel } from '@/lib/i18n'

import { AvailabilityCard } from './AvailabilityCard'
import { facilityCaveats } from './caveats'
import { FacilityAbout } from './FacilityAbout'
import { FacilityEvents } from './FacilityEvents'
import { FacilityHeader } from './FacilityHeader'
import { FacilityKpis } from './FacilityKpis'
import { ListingHistorySheet } from './ListingHistorySheet'
import { summarizeListings } from './listings'
import { ListingsSection } from './ListingsSection'
import { ManualObservationsPanel } from './ManualObservationsPanel'
import { useReturnFocus } from './parts'

export default function FacilityDetailPage() {
  const { key = '' } = useParams<{ key: string }>()
  const facility = useFacility(key)
  usePageTitle(facility.data?.name)

  if (facility.data === undefined) {
    if (facility.isError) {
      if (isApiError(facility.error) && facility.error.isNotFound) {
        return (
          <EmptyState
            icon={SearchX}
            title="Площадка не найдена"
            description={`Площадки «${key}» нет в реестре. Возможно, ссылка устарела.`}
            action={
              <Button asChild variant="secondary" size="sm">
                <Link to="/facilities">Все площадки</Link>
              </Button>
            }
          />
        )
      }
      return (
        <ErrorState
          title="Не удалось загрузить площадку"
          error={facility.error}
          onRetry={() => void facility.refetch()}
          retrying={facility.isFetching}
        />
      )
    }
    return <FacilityDetailSkeleton />
  }

  return (
    <>
      {facility.isError && (
        <StaleDataNotice error={facility.error} onRetry={() => void facility.refetch()} retrying={facility.isFetching} />
      )}
      <FacilityDetail key={facility.data.key} facility={facility.data} />
    </>
  )
}

function FacilityDetail({ facility }: { facility: Facility }) {
  const now = useNow(60_000)
  const today = osloDateKey(now)
  const summary = useAnalyticsSummary()
  const sources = useSources()
  const districts = useDistricts()

  const [listingParam, setListingParam] = useSearchParamState<string>('listing', '')
  const selectedId = /^\d+$/.test(listingParam) ? Number(listingParam) : null
  const [manualOpen, setManualOpen] = useState(false)
  const manualReturnFocus = useReturnFocus()

  const listings = useMemo(() => summarizeListings(facility.listings), [facility.listings])
  const listingsById = useMemo(() => new Map(facility.listings.map((l) => [l.id, l])), [facility.listings])
  const caveats = useMemo(() => facilityCaveats(facility, now), [facility, now])
  const state = resolveFacilityState(facility.key, summary.data, snapshotState(facility.latest_snapshot, facility.listings))
  const source = facility.source_key ? sources.data?.find((s) => s.key === facility.source_key) : undefined
  const districtName = districts.data?.find((d) => d.key === facility.district_key)?.name_ru ?? districtLabel(facility.district_key)
  const exposes = listings.exposesAvailability || facility.latest_snapshot?.units_available_sum != null
  /** No source, no snapshots, no listings: only manual observations can say anything. */
  const manualOnly = facility.source_key == null && facility.latest_snapshot == null && facility.listings.length === 0

  const openListing = useCallback((id: number) => setListingParam(String(id)), [setListingParam])
  const closeListing = useCallback(() => setListingParam(''), [setListingParam])

  return (
    <div className="space-y-8">
      <div className="space-y-5">
        <FacilityHeader
          facility={facility}
          state={state}
          districtName={districtName}
          source={source}
          sourcesLoading={sources.isPending}
          nowMs={now.getTime()}
          onAddObservation={() => setManualOpen(true)}
        />
        {caveats.length > 0 && (
          <div className={caveats.length > 1 ? 'grid gap-2 lg:grid-cols-2' : undefined} aria-label="Особенности данных" role="group">
            {caveats.map((c) => (
              <Callout key={c.id} tone={c.tone} title={c.title}>
                {c.text}
              </Callout>
            ))}
          </div>
        )}
      </div>

      {manualOnly ? (
        <div className="grid items-start gap-4 lg:grid-cols-3">
          <ManualObservationsPanel facilityKey={facility.key} onAdd={() => setManualOpen(true)} hideAddButton className="lg:col-span-2" />
          <FacilityAbout facility={facility} districtName={districtName} listings={listings} source={source} />
        </div>
      ) : (
        <>
          <FacilityKpis facility={facility} listings={listings} today={today} />

          {/* Chart and facts are about the same height, so this band has no dead column. The short
              «Ручные наблюдения» card gets its own full-width band instead of sitting alone next to a
              1000px events timeline. */}
          <div className="grid gap-4 lg:grid-cols-3">
            <AvailabilityCard
              facility={facility}
              exposesAvailability={exposes}
              since={summary.data?.data_since}
              today={today}
              className="lg:col-span-2"
            />
            <FacilityAbout facility={facility} districtName={districtName} listings={listings} source={source} />
          </div>

          <ListingsSection listings={facility.listings} selectedId={selectedId} onOpen={(l: Listing) => openListing(l.id)} />

          <ManualObservationsPanel facilityKey={facility.key} onAdd={() => setManualOpen(true)} />

          <FacilityEvents facilityKey={facility.key} listingsById={listingsById} onOpenListing={openListing} now={now} />
        </>
      )}

      <ListingHistorySheet
        listingId={selectedId}
        listingsById={listingsById}
        facilityName={facility.name}
        since={summary.data?.data_since}
        onClose={closeListing}
      />

      <Dialog open={manualOpen} onOpenChange={setManualOpen}>
        <DialogContent title="Новое ручное наблюдение" description={facility.name} size="lg" {...manualReturnFocus}>
          <ManualObservationForm
            facilityKey={facility.key}
            lockFacility
            onSuccess={() => setManualOpen(false)}
            onCancel={() => setManualOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </div>
  )
}

function FacilityDetailSkeleton() {
  return (
    <div className="space-y-8" role="status" aria-label="Загрузка площадки">
      <div className="space-y-2.5">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-3.5 w-56" />
        <Skeleton className="h-4 w-72 max-w-full" />
        <div className="flex gap-2 pt-1">
          <Skeleton className="h-6 w-28 rounded-full" />
          <Skeleton className="h-6 w-32 rounded-full" />
        </div>
      </div>
      <KpiPanelSkeleton />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-line bg-surface p-4 sm:p-5 lg:col-span-2">
          <Skeleton className="h-4 w-44" />
          <ChartSkeleton className="mt-6" height={240} />
        </div>
        <div className="rounded-xl border border-line bg-surface p-4 sm:p-5">
          <Skeleton className="h-4 w-28" />
          <SkeletonText lines={8} className="mt-5" />
        </div>
      </div>
      <div className="rounded-xl border border-line bg-surface">
        <TableSkeleton rows={6} columns={6} />
      </div>
    </div>
  )
}
