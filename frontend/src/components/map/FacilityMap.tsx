/**
 * Map of Example City with one marker per facility (MapLibre GL + CARTO Dark Matter / Positron).
 *
 *   <FacilityMap
 *     facilities={facilities.map(f => ({ key: f.key, name: f.name, lat: f.lat, lon: f.lon,
 *       state: resolveFacilityState(f.key, summary, overviewFacilityState(f)), size: f.listings_present,
 *       label: `${f.listings_available} из ${f.listings_present} свободно`, sublabel: f.operator_name,
 *       updatedAt: f.last_snapshot_at, href: `/facilities/${f.key}` }))}
 *     onSelect={(key) => …} height={420} />
 *
 * - Marker colour = state (available/soldout/unknown) with a glyph (never colour-only), size = `size`
 *   (listings count, sqrt scale). Markers are real <button>s: Tab + Enter open the popover.
 * - Markers closer than CLUSTER_PX at the current zoom are merged into one badge with the count and a
 *   split ring of the states inside it; clicking it zooms to its members. Around the sample district five
 *   facilities sit within ~20px of each other, which made them unreadable and unclickable.
 * - Below 768px the zoom controls are dropped (pinch works), markers shrink and the legend moves out
 *   of the map: as an overlay it covered a whole quadrant of a 350px-wide map.
 * - The basemap follows the theme; bounds fit the facilities (or the fallback region when no coordinates are available).
 * - Facilities without coordinates are listed under the map. Without WebGL the map is replaced by a note.
 * Import cost: maplibre (~1 MB) is only loaded by pages that render this component.
 */
import { MapPinOff, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'

import type { FacilityState } from '@/api/types'
import { useTheme } from '@/app/providers/ThemeProvider'
import { Button } from '@/components/ui/button'
import { StatusBadge, StatusDot } from '@/components/ui/status-badge'
import { cn } from '@/lib/cn'
import { formatRelative } from '@/lib/format'
import { useMediaQuery, usePrefersReducedMotion } from '@/lib/hooks'
import { FACILITY_STATE_LABELS, FACILITY_STATE_TONE } from '@/lib/i18n'

import {
  EXAMPLE_BOUNDS,
  AttributionControl,
  BASEMAP_STYLE,
  LngLatBounds,
  MAP_LOCALE_RU,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  hasWebGL,
} from './maplibre'

export interface MapFacility {
  key: string
  name: string
  lat: number | null | undefined
  lon: number | null | undefined
  state: FacilityState
  /** Drives marker size (listings present). */
  size?: number | null
  /** Main line in the popover, e.g. "9 из 20 позиций свободно". */
  label?: ReactNode
  /** Plain-text version of `label` for the marker's aria-label. */
  labelText?: string
  /** Operator or district. */
  sublabel?: string | null
  /** Last snapshot time (ISO). */
  updatedAt?: string | null
  /** Link target of the popover's "Открыть" button. */
  href?: string
}

export interface FacilityMapProps {
  facilities: readonly MapFacility[]
  /** Called when a marker (or a no-coordinates chip) is activated. */
  onSelect?: (key: string) => void
  /** Highlighted marker (e.g. hovered card). */
  selectedKey?: string | null
  height?: number | string
  ariaLabel?: string
  /** Replace the default popover body. */
  renderPopup?: (facility: MapFacility) => ReactNode
  showLegend?: boolean
  /** Hide the "без координат" list. */
  hideMissing?: boolean
  className?: string
}

const GLYPH: Record<FacilityState, string> = {
  available: '<path d="M4 8.5 6.8 11 12 5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  // A diagonal slash inside the pin's circle = the ⊘ every badge in this app uses for "sold out".
  // The map used a «−» that appears nowhere else in the product.
  soldout: '<path d="M5.2 10.8 10.8 5.2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  unknown:
    '<path d="M6.2 6.2a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.1v.4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><circle cx="8" cy="12" r="1.1" fill="currentColor"/>',
}

const STATE_VAR: Record<FacilityState, string> = {
  available: 'var(--available)',
  soldout: 'var(--soldout)',
  unknown: 'var(--unknown)',
}

const STATE_ORDER: FacilityState[] = ['available', 'soldout', 'unknown']

/** Markers whose projected centres are closer than this merge into one badge. */
const CLUSTER_PX = 34

type LocatedFacility = MapFacility & { lat: number; lon: number }

export interface FacilityCluster {
  /** Stable across renders while the membership does not change. */
  key: string
  lat: number
  lon: number
  members: LocatedFacility[]
}

function mercator(lat: number, lon: number, worldSize: number): { x: number; y: number } {
  const clamped = Math.max(-85.05, Math.min(85.05, lat))
  const s = Math.sin((clamped * Math.PI) / 180)
  return {
    x: ((lon + 180) / 360) * worldSize,
    y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * worldSize,
  }
}

/**
 * Greedy pixel-distance clustering at a given zoom. Pure Web Mercator maths, so it does not depend
 * on the live map instance (pan never changes the distance between two fixed points, only zoom does).
 */
export function clusterFacilities(
  facilities: readonly LocatedFacility[],
  zoom: number,
  thresholdPx = CLUSTER_PX,
): FacilityCluster[] {
  const worldSize = 512 * 2 ** zoom
  const acc: { members: LocatedFacility[]; x: number; y: number }[] = []
  for (const f of facilities) {
    const p = mercator(f.lat, f.lon, worldSize)
    const hit = acc.find((c) => Math.hypot(c.x / c.members.length - p.x, c.y / c.members.length - p.y) < thresholdPx)
    if (hit) {
      hit.members.push(f)
      hit.x += p.x
      hit.y += p.y
    } else {
      acc.push({ members: [f], x: p.x, y: p.y })
    }
  }
  return acc.map((c) => ({
    key: c.members.map((m) => m.key).sort().join('|'),
    lat: c.members.reduce((sum, m) => sum + m.lat, 0) / c.members.length,
    lon: c.members.reduce((sum, m) => sum + m.lon, 0) / c.members.length,
    members: c.members,
  }))
}

/** conic-gradient describing the mix of states inside a cluster badge. */
function clusterRing(members: readonly LocatedFacility[]): string {
  const counts = STATE_ORDER.map((s) => ({ s, n: members.filter((m) => m.state === s).length })).filter((c) => c.n > 0)
  if (counts.length === 1) return STATE_VAR[counts[0].s]
  let from = 0
  const stops = counts.map((c) => {
    const to = from + (c.n / members.length) * 360
    const stop = `${STATE_VAR[c.s]} ${from.toFixed(1)}deg ${to.toFixed(1)}deg`
    from = to
    return stop
  })
  return `conic-gradient(from -90deg, ${stops.join(', ')})`
}

function markerSize(size: number | null | undefined, maxSize: number, compact: boolean): number {
  const base = compact ? 17 : 20
  const span = compact ? 8 : 14
  if (!size || size <= 0 || maxSize <= 0) return base
  return Math.round(base + span * Math.sqrt(Math.min(1, size / maxSize)))
}

function hasCoords(f: MapFacility): f is LocatedFacility {
  return typeof f.lat === 'number' && typeof f.lon === 'number' && Number.isFinite(f.lat) && Number.isFinite(f.lon)
}

export function FacilityMap({
  facilities,
  onSelect,
  selectedKey,
  height = 420,
  ariaLabel = 'Карта площадок в Example City',
  renderPopup,
  showLegend = true,
  hideMissing = false,
  className,
}: FacilityMapProps) {
  const [supported] = useState(hasWebGL)
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const markersRef = useRef(new Map<string, { marker: Marker; el: HTMLButtonElement }>())
  const popupRef = useRef<Popup | null>(null)
  const [popupNode] = useState(() => document.createElement('div'))
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const [zoom, setZoom] = useState(12)
  const { resolvedTheme } = useTheme()
  const themeRef = useRef(resolvedTheme)
  const reduced = usePrefersReducedMotion()
  const wide = useMediaQuery('(min-width: 768px)')
  const onSelectRef = useRef(onSelect)
  useEffect(() => {
    onSelectRef.current = onSelect
  }, [onSelect])

  const located = useMemo(() => facilities.filter(hasCoords), [facilities])
  const missing = useMemo(() => facilities.filter((f) => !hasCoords(f)), [facilities])
  const boundsKey = located.map((f) => `${f.key}:${f.lat.toFixed(4)},${f.lon.toFixed(4)}`).join('|')
  const maxSize = Math.max(1, ...facilities.map((f) => f.size ?? 0))
  const active = activeKey ? facilities.find((f) => f.key === activeKey) : undefined
  const clusters = useMemo(() => clusterFacilities(located, zoom), [located, zoom])

  const expandCluster = useCallback(
    (members: LocatedFacility[]) => {
      const map = mapRef.current
      if (!map) return
      const bounds = new LngLatBounds()
      members.forEach((m) => bounds.extend([m.lon, m.lat]))
      map.fitBounds(bounds, { padding: 96, maxZoom: 17, duration: reduced ? 0 : 400 })
    },
    [reduced],
  )
  const expandRef = useRef(expandCluster)
  useEffect(() => {
    expandRef.current = expandCluster
  }, [expandCluster])

  // ---- create the map once ------------------------------------------------------------------
  useEffect(() => {
    const container = containerRef.current
    if (!supported || !container) return
    const coarse = window.matchMedia('(pointer: coarse)').matches
    // The +/− stack costs ~80×70px of a 350px-wide map and duplicates pinch/double-tap on phones.
    const narrow = window.matchMedia('(max-width: 767px)').matches
    const map = new MapLibreMap({
      container,
      style: BASEMAP_STYLE[themeRef.current],
      bounds: EXAMPLE_BOUNDS,
      fitBoundsOptions: { padding: 40 },
      minZoom: 7,
      maxZoom: 17,
      attributionControl: false,
      cooperativeGestures: coarse,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      locale: MAP_LOCALE_RU,
      fadeDuration: 0,
    })
    map.touchZoomRotate.disableRotation()
    if (!narrow) map.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    map.addControl(new AttributionControl({ compact: true }), 'bottom-right')
    mapRef.current = map

    const popup = new Popup({ closeButton: false, closeOnClick: true, offset: 18, maxWidth: '300px', focusAfterOpen: false })
    popup.setDOMContent(popupNode)
    popup.on('close', () => setActiveKey(null))
    popupRef.current = popup

    // Clusters only have to be rebuilt when the scale changes, not on every pan frame.
    const syncZoom = () => setZoom(Math.round(map.getZoom() * 4) / 4)
    map.on('zoomend', syncZoom)
    map.on('load', syncZoom)
    syncZoom()

    const ro = new ResizeObserver(() => map.resize())
    ro.observe(container)
    const markers = markersRef.current
    return () => {
      ro.disconnect()
      map.off('zoomend', syncZoom)
      map.off('load', syncZoom)
      popup.remove()
      markers.forEach(({ marker }) => marker.remove())
      markers.clear()
      map.remove()
      mapRef.current = null
      popupRef.current = null
    }
  }, [supported, popupNode])

  // ---- basemap follows the theme --------------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map || themeRef.current === resolvedTheme) return
    themeRef.current = resolvedTheme
    map.setStyle(BASEMAP_STYLE[resolvedTheme])
  }, [resolvedTheme])

  // ---- markers ------------------------------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const markers = markersRef.current
    const seen = new Set<string>()
    for (const cluster of clusters) {
      seen.add(cluster.key)
      let entry = markers.get(cluster.key)
      if (!entry) {
        const el = document.createElement('button')
        el.type = 'button'
        el.className = 'fm-marker'
        const pin = document.createElement('span')
        pin.className = 'fm-pin'
        el.appendChild(pin)
        const marker = new Marker({ element: el, anchor: 'center' }).setLngLat([cluster.lon, cluster.lat]).addTo(map)
        entry = { marker, el }
        markers.set(cluster.key, entry)
      }
      const { marker, el } = entry
      const members = cluster.members
      const single = members.length === 1
      marker.setLngLat([cluster.lon, cluster.lat])
      el.dataset.cluster = String(!single)
      el.dataset.selected = String(
        members.some((m) => m.key === selectedKey || m.key === activeKey),
      )
      const pin = el.firstElementChild as HTMLElement

      if (single) {
        const f = members[0]
        const size = markerSize(f.size, maxSize, !wide)
        el.dataset.state = f.state
        el.style.setProperty('--fm-size', `${size}px`)
        el.style.removeProperty('--fm-ring')
        el.setAttribute('aria-label', [f.name, FACILITY_STATE_LABELS[f.state], f.labelText].filter(Boolean).join('. '))
        if (pin.dataset.glyph !== f.state) {
          pin.dataset.glyph = f.state
          pin.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${GLYPH[f.state]}</svg>`
        }
      } else {
        el.dataset.state = 'cluster'
        el.style.setProperty('--fm-size', `${wide ? 34 : 28}px`)
        el.style.setProperty('--fm-ring', clusterRing(members))
        el.setAttribute(
          'aria-label',
          `${members.length} площадок рядом: ${members.map((m) => m.name).join(', ')}. Нажмите, чтобы приблизить`,
        )
        const glyph = `count:${members.length}`
        if (pin.dataset.glyph !== glyph) {
          pin.dataset.glyph = glyph
          pin.innerHTML = `<span class="fm-count">${members.length}</span>`
        }
      }

      el.onclick = (e) => {
        e.stopPropagation()
        if (single) {
          setActiveKey(members[0].key)
          onSelectRef.current?.(members[0].key)
        } else {
          setActiveKey(null)
          expandRef.current(members)
        }
      }
    }
    for (const [key, { marker }] of markers) {
      if (!seen.has(key)) {
        marker.remove()
        markers.delete(key)
      }
    }
  }, [clusters, maxSize, selectedKey, activeKey, wide])

  // ---- fit bounds when the set of facilities changes ------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    // Reserve the gutters the map chrome occupies so no marker lands under the +/− stack or the
    // attribution pill.
    const padding = wide
      ? { top: 24, bottom: 56, left: 24, right: 72 }
      : { top: 32, bottom: 48, left: 32, right: 36 }
    if (located.length === 0) {
      map.fitBounds(EXAMPLE_BOUNDS, { padding, duration: 0 })
      return
    }
    const bounds = new LngLatBounds()
    located.forEach((f) => bounds.extend([f.lon, f.lat]))
    map.fitBounds(bounds, { padding, maxZoom: 13.5, duration: reduced ? 0 : 400 })
    // boundsKey captures the coordinates; `located` identity changes on every refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundsKey, reduced, wide])

  // ---- popover ------------------------------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    const popup = popupRef.current
    if (!map || !popup) return
    if (active && hasCoords(active)) {
      popup.setLngLat([active.lon, active.lat])
      if (!popup.isOpen()) popup.addTo(map)
    } else if (popup.isOpen()) {
      popup.remove()
    }
  }, [active])

  if (!supported) {
    return (
      <div className={cn('rounded-xl border border-line bg-inset', className)}>
        <div className="flex items-center gap-3 px-4 py-6 text-[13px] text-fg-3" role="note">
          <MapPinOff className="size-5 shrink-0" aria-hidden />
          Карта недоступна в этом браузере (нет WebGL). Площадки перечислены ниже.
        </div>
        <MissingList facilities={facilities} onSelect={onSelect} title="Площадки" />
      </div>
    )
  }

  return (
    <div className={cn('min-w-0', className)}>
      <div
        className="fm-root relative isolate overflow-hidden rounded-xl border border-line bg-inset"
        style={{ height }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && activeKey) {
            e.stopPropagation()
            const el = [...markersRef.current.entries()].find(([key]) => key.split('|').includes(activeKey))?.[1].el
            setActiveKey(null)
            el?.focus()
          }
        }}
      >
        {/* Inline position: maplibre-gl.css (unlayered) sets `.maplibregl-map { position: relative }`,
            which beats Tailwind's layered `absolute` utility. */}
        <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} role="region" aria-label={ariaLabel} />
        {showLegend && wide && <MapLegend overlay />}
      </div>

      {showLegend && !wide && <MapLegend />}

      {!hideMissing && missing.length > 0 && <MissingList facilities={missing} onSelect={onSelect} title="Без координат" />}

      {active &&
        createPortal(
          renderPopup ? renderPopup(active) : <DefaultPopup facility={active} onClose={() => setActiveKey(null)} />,
          popupNode,
        )}
    </div>
  )
}

function DefaultPopup({ facility: f, onClose }: { facility: MapFacility; onClose: () => void }) {
  return (
    // 272px truncated «operators_7 · Sample district name…»; 312px + two lines fits every district.
    <div className="w-[19.5rem] max-w-[calc(100vw-2.5rem)] p-3.5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-5 text-fg">{f.name}</p>
          {f.sublabel && <p className="line-clamp-2 text-xs leading-4 text-fg-3">{f.sublabel}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть"
          className="focus-ring -m-1 shrink-0 rounded-md p-1 text-fg-3 transition-colors hover:bg-surface-3 hover:text-fg"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <StatusBadge facilityState={f.state} size="sm" />
      </div>
      {f.label && <div className="num mt-2 text-[13px] text-fg-2">{f.label}</div>}
      {f.updatedAt && <p className="num mt-1 text-xs text-fg-3">Обновлено {formatRelative(f.updatedAt)}</p>}
      {f.href && (
        <Button asChild size="sm" variant="secondary" className="mt-3 w-full">
          <Link to={f.href} onClick={onClose}>
            Открыть
          </Link>
        </Button>
      )}
    </div>
  )
}

/** `overlay`: floats inside the map (desktop). Otherwise a chip row under it (phones). */
function MapLegend({ overlay = false }: { overlay?: boolean }) {
  const states: FacilityState[] = ['available', 'soldout', 'unknown']
  return (
    <ul
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fg-2',
        overlay
          ? 'pointer-events-none absolute bottom-2 left-2 z-[2] max-w-[calc(100%-1rem)] rounded-lg bg-[color-mix(in_oklab,var(--surface)_86%,transparent)] px-2.5 py-1.5 shadow-raised backdrop-blur-sm'
          : 'mt-2 px-1',
      )}
      aria-label="Легенда карты"
    >
      {states.map((s) => (
        <li key={s} className="inline-flex items-center gap-1.5">
          <StatusDot tone={FACILITY_STATE_TONE[s]} />
          {FACILITY_STATE_LABELS[s]}
        </li>
      ))}
      {/* «размер — число позиций» alone was misleading once markers cluster: the «2» and «3» a reader
          sees on a grey pin are facility counts, not listing counts. */}
      <li className="inline-flex items-center gap-1.5 text-fg-3">
        <span aria-hidden className="grid size-3.5 place-items-center rounded-full border border-line-strong bg-surface-3 text-[8px] font-medium text-fg-2">
          N
        </span>
        N площадок рядом
      </li>
      <li className="text-fg-3">размер — число позиций у одиночной метки</li>
    </ul>
  )
}

function MissingList({
  facilities,
  onSelect,
  title,
}: {
  facilities: readonly MapFacility[]
  onSelect?: (key: string) => void
  title: string
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5 px-1 text-xs text-fg-3">
      <span>{title}:</span>
      {facilities.map((f) => {
        const body = (
          <>
            <StatusDot tone={FACILITY_STATE_TONE[f.state]} />
            <span className="max-w-48 truncate">{f.name}</span>
            <span className="sr-only">, {FACILITY_STATE_LABELS[f.state]}</span>
          </>
        )
        // min-h-9: a 22px chip is under the thumb minimum on a phone.
        const cls = 'inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-fg-2'
        if (f.href) {
          return (
            <Link key={f.key} to={f.href} onClick={() => onSelect?.(f.key)} className={cn(cls, 'focus-ring hover:bg-surface-2')}>
              {body}
            </Link>
          )
        }
        if (onSelect) {
          return (
            <button key={f.key} type="button" onClick={() => onSelect(f.key)} className={cn(cls, 'focus-ring hover:bg-surface-2')}>
              {body}
            </button>
          )
        }
        return (
          <span key={f.key} className={cls}>
            {body}
          </span>
        )
      })}
    </div>
  )
}
