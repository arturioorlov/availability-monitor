/**
 * Unit size buckets (spec §4 /prices): ≤2, 2–4, 4–6, 6–9, 9–14, >14 м².
 * Upper bounds are inclusive: 2.0 → "0-2", 4.0 → "2-4", 14.0 → "9-14", 14.1 → "14+".
 * Keys match the backend analytics `bucket` values (backend/src/storagemon/api/analytics.py SIZE_BUCKETS).
 */

export interface SizeBucket {
  key: '0-2' | '2-4' | '4-6' | '6-9' | '9-14' | '14+'
  /** "≤2 м²" */
  label: string
  /** Label without unit for dense axes: "≤2" */
  short: string
  /** exclusive lower bound (null = open) */
  min: number | null
  /** inclusive upper bound (null = open) */
  max: number | null
}

export const SIZE_BUCKETS: readonly SizeBucket[] = [
  { key: '0-2', label: '≤2 м²', short: '≤2', min: null, max: 2 },
  { key: '2-4', label: '2–4 м²', short: '2–4', min: 2, max: 4 },
  { key: '4-6', label: '4–6 м²', short: '4–6', min: 4, max: 6 },
  { key: '6-9', label: '6–9 м²', short: '6–9', min: 6, max: 9 },
  { key: '9-14', label: '9–14 м²', short: '9–14', min: 9, max: 14 },
  { key: '14+', label: '>14 м²', short: '>14', min: 14, max: null },
]

export type SizeBucketKey = SizeBucket['key']

export function sizeBucket(sizeM2: number | null | undefined): SizeBucket | null {
  if (sizeM2 == null || !Number.isFinite(sizeM2) || sizeM2 <= 0) return null
  return SIZE_BUCKETS.find((b) => (b.min === null || sizeM2 > b.min) && (b.max === null || sizeM2 <= b.max)) ?? null
}

/** "≤2 м²"; unknown keys are returned as-is. */
export function sizeBucketLabel(key: string): string {
  return SIZE_BUCKETS.find((b) => b.key === key)?.label ?? key
}

/** Median of numbers (ignores null/NaN); null for an empty list. */
export function median(values: readonly (number | null | undefined)[]): number | null {
  const nums = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b)
  if (!nums.length) return null
  const mid = Math.floor(nums.length / 2)
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2
}
