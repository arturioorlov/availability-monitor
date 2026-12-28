/**
 * MapLibre GL v6 setup for Vite.
 *
 * v6 ships its worker as an ES module that imports `./maplibre-gl-shared.mjs`. Vite's `?worker&url`
 * bundles that worker (with its shared chunk) into one same-origin file, so it satisfies the CSP
 * (`worker-src 'self' blob:`) in production and works in `vite dev`.
 */
import 'maplibre-gl/dist/maplibre-gl.css'
import './map.css'

import { setWorkerUrl } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'

setWorkerUrl(workerUrl)

export * from 'maplibre-gl'

/** CARTO GL basemaps (attribution comes from the style's sources). */
export const BASEMAP_STYLE = {
  dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
  light: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
} as const

/** Default extent when the registry has no coordinates ([west, south], [east, north]). */
export const EXAMPLE_BOUNDS: [[number, number], [number, number]] = [
  [-12.0, 36.0],
  [29.0, 70.0],
]

export const MAP_LOCALE_RU: Record<string, string> = {
  'NavigationControl.ZoomIn': 'Приблизить',
  'NavigationControl.ZoomOut': 'Отдалить',
  'NavigationControl.ResetBearing': 'Сбросить поворот',
  'AttributionControl.ToggleAttribution': 'Источники карты',
  'Popup.Close': 'Закрыть',
  'CooperativeGesturesHandler.WindowsHelpText': 'Чтобы менять масштаб, прокручивайте с зажатым Ctrl',
  'CooperativeGesturesHandler.MacHelpText': 'Чтобы менять масштаб, прокручивайте с зажатым ⌘',
  'CooperativeGesturesHandler.MobileHelpText': 'Двигайте карту двумя пальцами',
}

/** WebGL availability check (no map without it; FacilityMap then shows a list). */
export function hasWebGL(): boolean {
  if (typeof document === 'undefined') return false
  try {
    const canvas = document.createElement('canvas')
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'))
  } catch {
    return false
  }
}
