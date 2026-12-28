/**
 * Resolved chart colours for the active theme (Recharts needs concrete values in SVG attributes).
 * Recomputed when the theme changes; ThemeProvider stamps <html data-theme> before re-rendering.
 */
import { useMemo } from 'react'

import { useTheme } from '@/app/providers/ThemeProvider'
import type { SeriesSlot } from '@/lib/colors'
import type { StatusTone } from '@/lib/i18n'

export interface ChartTheme {
  series: Record<SeriesSlot, string>
  muted: string
  grid: string
  axis: string
  surface: string
  surface2: string
  fg: string
  fg2: string
  fg3: string
  accent: string
  status: Record<StatusTone, string>
}

const FALLBACK: ChartTheme = {
  series: { 1: '#3987e5', 2: '#d95926', 3: '#199e70', 4: '#c98500', 5: '#d55181', 6: '#b98749', 7: '#9085e9', 8: '#e66767' },
  muted: '#6a6f76',
  grid: 'rgba(255,255,255,0.06)',
  axis: 'rgba(255,255,255,0.16)',
  surface: '#15191d',
  surface2: '#1c2126',
  fg: '#eff2f5',
  fg2: '#bcc1c7',
  fg3: '#9399a0',
  accent: '#5cc6d7',
  status: { available: '#71d790', soldout: '#e996a0', reserve: '#f6bc5d', unknown: '#a5acb2', waitlist: '#bcabf1' },
}

function readTheme(): ChartTheme {
  if (typeof window === 'undefined' || typeof getComputedStyle === 'undefined') return FALLBACK
  const cs = getComputedStyle(document.documentElement)
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback
  return {
    series: {
      1: v('--chart-1', FALLBACK.series[1]),
      2: v('--chart-2', FALLBACK.series[2]),
      3: v('--chart-3', FALLBACK.series[3]),
      4: v('--chart-4', FALLBACK.series[4]),
      5: v('--chart-5', FALLBACK.series[5]),
      6: v('--chart-6', FALLBACK.series[6]),
      7: v('--chart-7', FALLBACK.series[7]),
      8: v('--chart-8', FALLBACK.series[8]),
    },
    muted: v('--chart-muted', FALLBACK.muted),
    grid: v('--chart-grid', FALLBACK.grid),
    axis: v('--chart-axis', FALLBACK.axis),
    surface: v('--chart-surface', FALLBACK.surface),
    surface2: v('--surface-2', FALLBACK.surface2),
    fg: v('--fg', FALLBACK.fg),
    fg2: v('--fg-2', FALLBACK.fg2),
    fg3: v('--fg-3', FALLBACK.fg3),
    accent: v('--accent', FALLBACK.accent),
    status: {
      available: v('--available', FALLBACK.status.available),
      soldout: v('--soldout', FALLBACK.status.soldout),
      reserve: v('--reserve', FALLBACK.status.reserve),
      unknown: v('--unknown', FALLBACK.status.unknown),
      waitlist: v('--waitlist', FALLBACK.status.waitlist),
    },
  }
}

export function useChartTheme(): ChartTheme {
  const { resolvedTheme } = useTheme()
  // resolvedTheme is the cache key: the DOM attribute is already updated when it changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => readTheme(), [resolvedTheme])
}

/** Colour reference used by chart props: a series slot, a status tone, 'accent' or 'muted'. */
export type ChartColor = SeriesSlot | StatusTone | 'accent' | 'muted'

export function resolveColor(theme: ChartTheme, color: ChartColor | undefined, fallbackSlot: SeriesSlot = 1): string {
  if (color === undefined) return theme.series[fallbackSlot]
  if (typeof color === 'number') return theme.series[color]
  if (color === 'accent') return theme.accent
  if (color === 'muted') return theme.muted
  return theme.status[color]
}

/** Shared axis props (11px muted ticks, no tick lines, hairline axis). */
export function axisProps(theme: ChartTheme) {
  return {
    tick: { fill: theme.fg3, fontSize: 11, fontFamily: 'inherit' },
    tickLine: false,
    axisLine: { stroke: theme.axis, strokeWidth: 1 },
    tickMargin: 8,
  } as const
}
