import { ArrowDownRight, ArrowUpRight, Info, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { Sparkline } from '@/components/charts/Sparkline'
import { cn } from '@/lib/cn'
import { EMPTY, formatDelta, formatInt } from '@/lib/format'
import type { StatusTone } from '@/lib/i18n'

import { AnimatedNumber } from './animated-number'
import { KpiTileSkeleton } from './skeleton'
import { STATUS_TONE_TEXT } from './status-badge'
import { Tooltip } from './tooltip'

export interface KpiDelta {
  value: number
  /** "за 7 дней", "к вчера" */
  label?: string
  /** Which direction is good for the reader (colours the delta). Default 'neutral'. */
  goodWhen?: 'up' | 'down' | 'neutral'
  format?: (n: number) => string
}

export interface KpiTileProps {
  label: ReactNode
  value: number | null | undefined
  /** Default formatInt. E.g. formatNokPerM2 for prices. */
  format?: (n: number) => string
  /** Text after the number, e.g. "из 12". */
  suffix?: ReactNode
  delta?: KpiDelta | null
  /** Secondary line under the number: "ещё 4 площадки без точных чисел". */
  hint?: ReactNode
  /** Tooltip with a definition of the metric (shown via an info icon). */
  info?: ReactNode
  icon?: LucideIcon
  tone?: StatusTone | 'accent' | 'neutral'
  /** Optional 12-ish point trend (sparkline in muted ink, last point accented). */
  trend?: (number | null)[]
  loading?: boolean
  className?: string
}

const TONE_ICON_CLASS: Record<NonNullable<KpiTileProps['tone']>, string> = {
  ...STATUS_TONE_TEXT,
  accent: 'text-accent',
  neutral: 'text-fg-3',
}

/**
 * KPI stat tile: label, large count-up number, optional delta/hint/trend.
 *   <KpiTile label="Свободно боксов сейчас" value={42} hint="ещё 4 площадки без точных чисел" icon={PackageOpen} tone="available" />
 */
export function KpiTile({
  label,
  value,
  format = formatInt,
  suffix,
  delta,
  hint,
  info,
  icon: Icon,
  tone = 'neutral',
  trend,
  loading,
  className,
}: KpiTileProps) {
  if (loading) return <KpiTileSkeleton className={className} />

  const deltaTone =
    !delta || delta.value === 0 || !delta.goodWhen || delta.goodWhen === 'neutral'
      ? 'text-fg-3'
      : (delta.value > 0) === (delta.goodWhen === 'up')
        ? 'text-available'
        : 'text-soldout'

  return (
    <div className={cn('flex min-w-0 flex-col rounded-xl border border-line bg-surface p-4 sm:p-5', className)}>
      <div className="flex items-center gap-2 text-[13px] leading-5 text-fg-2">
        {Icon && <Icon className={cn('size-4 shrink-0', TONE_ICON_CLASS[tone])} aria-hidden />}
        <span className="min-w-0 truncate">{label}</span>
        {info && (
          <Tooltip content={info}>
            <button type="button" className="focus-ring -m-1 ml-auto rounded p-1 text-fg-3 hover:text-fg" aria-label="Что это значит">
              <Info className="size-3.5" aria-hidden />
            </button>
          </Tooltip>
        )}
      </div>

      <div className="mt-2 flex items-end justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="num text-kpi text-fg">
            {value == null ? EMPTY : <AnimatedNumber value={value} format={format} />}
          </span>
          {suffix && <span className="num truncate text-sm text-fg-3">{suffix}</span>}
        </div>
        {trend && trend.filter((v) => v != null).length >= 2 && (
          <Sparkline values={trend} width={84} height={28} className="mb-1 shrink-0" ariaLabel="Динамика" />
        )}
      </div>

      {(delta || hint) && (
        <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] leading-5">
          {delta && (
            <span className={cn('num inline-flex items-center gap-0.5 font-medium', deltaTone)}>
              {delta.value > 0 ? (
                <ArrowUpRight className="size-3.5" aria-hidden />
              ) : delta.value < 0 ? (
                <ArrowDownRight className="size-3.5" aria-hidden />
              ) : null}
              {(delta.format ?? formatDelta)(delta.value)}
              {delta.label && <span className="font-normal text-fg-3">&nbsp;{delta.label}</span>}
            </span>
          )}
          {hint && <span className="min-w-0 text-fg-3">{hint}</span>}
        </div>
      )}
    </div>
  )
}
