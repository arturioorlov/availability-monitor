/**
 * Map block of the overview. MapLibre (~1 MB) is split into its own chunk and loaded after the
 * page renders, so the KPIs and district cards never wait for it.
 */
import { MapPinOff } from 'lucide-react'
import { lazy, Suspense, useMemo } from 'react'

import type { MapFacility } from '@/components/map/FacilityMap'
import { Skeleton } from '@/components/ui/skeleton'

import { facilityAvailabilityText, type FacilityRow } from './overview-model'

const FacilityMap = lazy(() => import('@/components/map/FacilityMap').then((m) => ({ default: m.FacilityMap })))

export function toMapFacility(row: FacilityRow): MapFacility {
  const label = facilityAvailabilityText(row)
  return {
    key: row.key,
    name: row.name,
    lat: row.lat,
    lon: row.lon,
    state: row.state,
    size: row.listingsPresent,
    label,
    labelText: label,
    sublabel: `${row.operatorName} · ${row.districtName}`,
    updatedAt: row.lastSnapshotAt,
    href: `/facilities/${encodeURIComponent(row.key)}`,
  }
}

export interface OverviewMapProps {
  rows: readonly FacilityRow[]
  /** Marker to emphasise (hovered facility row). */
  highlightKey?: string | null
  height: number
}

export function OverviewMap({ rows, highlightKey, height }: OverviewMapProps) {
  const facilities = useMemo(() => rows.map(toMapFacility), [rows])
  return (
    <Suspense fallback={<MapSkeleton height={height} />}>
      <FacilityMap facilities={facilities} selectedKey={highlightKey} height={height} ariaLabel="Карта площадок в Example City" />
    </Suspense>
  )
}

export function MapSkeleton({ height }: { height: number }) {
  return (
    <div
      className="relative overflow-hidden rounded-xl border border-line bg-inset"
      style={{ height }}
      role="status"
      aria-label="Загрузка карты"
    >
      <Skeleton className="absolute inset-0 rounded-none" />
    </div>
  )
}

/** Shown instead of the map when facilities failed to load (the districts block offers the retry). */
export function MapUnavailable({ height }: { height: number }) {
  return (
    <div
      className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong bg-inset px-4 text-[13px] text-fg-3"
      style={{ height: Math.min(height, 160) }}
    >
      <MapPinOff className="size-4 shrink-0" aria-hidden />
      Карта появится, когда загрузится список площадок
    </div>
  )
}
