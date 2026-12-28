/**
 * Colour assignment for data series. Colour follows the ENTITY, never its rank: a district or
 * operator keeps its slot when filters remove other series (dataviz rule).
 *
 * Slots are 1..8 and map to CSS variables --chart-1..8 (tokens.css). In JS/SVG use
 * `seriesVar(slot)` or resolved values from useChartTheme() (components/charts/theme.ts).
 *
 * Status colours (available/soldout/reserve/unknown/waitlist) are reserved for status and are
 * never used as series colours.
 */

export type SeriesSlot = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8

export const seriesVar = (slot: SeriesSlot): string => `var(--chart-${slot})`

/** Districts: 4 fixed slots (adjacent-pair validated for lines/bars in both themes). */
export const DISTRICT_SLOT: Record<string, SeriesSlot> = {
  'demo-district': 1,
  districts_1: 1,
  district_two: 2,
  districts_3: 3,
  fictional_0: 4,
}

/**
 * Operators: fixed slots for operators that publish prices. Operators without a slot fold into
 * "Прочие" (muted). Scatter plots validate only 3 colours pairwise, so with more than 3 operators
 * visible use emphasis (highlight one, mute the rest) or the legend toggle.
 */
export const OPERATOR_SLOT: Record<string, SeriesSlot> = {
  'demo-operator': 1,
  'operators_2': 1,
  operators_1: 2,
  'operators_3': 3,
  operators_4: 4,
  'operators_7': 5,
  'operators_6': 6,
  'operators_5': 7,
  operators_8: 8,
}

export function districtSlot(key: string): SeriesSlot | null {
  return DISTRICT_SLOT[key] ?? null
}

export function operatorSlot(key: string): SeriesSlot | null {
  return OPERATOR_SLOT[key] ?? null
}

/** Facility key → operator key for the registry (facility keys start with the operator slug). */
export function operatorKeyFromFacilityKey(facilityKey: string): string {
  if (facilityKey === 'demo-depot') return 'demo-operator'
  if (facilityKey.startsWith('operators_2-')) return 'operators_2'
  if (facilityKey.startsWith('operators_7-')) return 'operators_7'
  if (facilityKey.startsWith('operators_3')) return 'operators_3'
  if (facilityKey.startsWith('operators_4-')) return 'operators_4'
  if (facilityKey.startsWith('operators_5')) return 'operators_5'
  if (facilityKey.startsWith('operators_6')) return 'operators_6'
  if (facilityKey.startsWith('operators_1-')) return 'operators_1'
  if (facilityKey.startsWith('operators_8-')) return 'operators_8'
  if (facilityKey.startsWith('operators_9-')) return 'operators_9'
  if (facilityKey.startsWith('operators_10-')) return 'operators_10'
  if (facilityKey.startsWith('operators_11')) return 'operators_11'
  return facilityKey
}
