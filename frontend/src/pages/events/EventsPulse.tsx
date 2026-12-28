/**
 * One quiet line above the event feed: what happened in the last 7 days (AnalyticsSummary.events_7d).
 * Freed / taken are the demand signal; prices and promos are the market signal.
 */
import { ArrowDownRight, ArrowUpRight, BadgePercent, RefreshCw, Tags, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'

import type { AnalyticsSummary } from '@/api/types'
import { Button } from '@/components/ui/button'
import type { QueryLike } from '@/components/ui/query-state'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/cn'
import { formatCount, formatInt } from '@/lib/format'

export function EventsPulse({ summary }: { summary: QueryLike<AnalyticsSummary> }) {
  const data = summary.data
  if (!data) {
    if (summary.isError) {
      return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line bg-surface px-4 py-2.5 text-[13px] text-fg-3">
          <TriangleAlert className="size-4 shrink-0 text-danger" aria-hidden />
          <span className="min-w-0 flex-1">Сводка за 7 дней не загрузилась</span>
          <Button variant="ghost" size="xs" onClick={() => void summary.refetch()} loading={summary.isFetching}>
            <RefreshCw aria-hidden />
            Повторить
          </Button>
        </div>
      )
    }
    return <Skeleton className="h-[46px] rounded-xl" />
  }

  const e7 = data.events_7d
  if (e7.total === 0) {
    return (
      <p className="rounded-xl border border-line bg-surface px-4 py-3 text-[13px] text-fg-3 sm:px-5">
        За последние 7 дней событий не было.
      </p>
    )
  }

  const prices = e7.by_group.prices ?? 0
  const promos = e7.by_group.promos ?? 0
  if (e7.freed === 0 && e7.rented === 0 && prices === 0 && promos === 0) {
    return (
      <p className="num rounded-xl border border-line bg-surface px-4 py-3 text-[13px] text-fg-3 sm:px-5">
        <span className="font-medium text-fg-2">За 7 дней</span> — {formatCount(e7.total, ['событие', 'события', 'событий'])}; освобождений,
        сдач и изменений цен пока не было.
      </p>
    )
  }

  return (
    <section
      aria-label="События за 7 дней"
      className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-line bg-surface px-4 py-3 text-[13px] sm:px-5"
    >
      <span className="w-full font-medium text-fg-2 sm:w-auto">За 7 дней</span>
      <Stat icon={<ArrowUpRight className="text-available" />} label="освободилось" value={e7.freed} />
      <Stat icon={<ArrowDownRight className="text-soldout" />} label="сдано" value={e7.rented} />
      <Stat icon={<Tags className="text-fg-3" />} label="изменений цен" value={prices} />
      <Stat icon={<BadgePercent className="text-fg-3" />} label="по акциям" value={promos} />
      {/* labelled: this total and the filtered total under the filters sat 80px apart, both bare */}
      <span className="num text-fg-3 sm:ml-auto">
        за 7 дней: {formatCount(e7.total, ['событие', 'события', 'событий'])}
        {e7.major > 0 && <>, важных {formatInt(e7.major)}</>}
      </span>
    </section>
  )
}

function Stat({ icon, label, value }: { icon: ReactNode; label: string; value: number }) {
  return (
    <span className={cn('num inline-flex items-center gap-1.5 text-fg-3 [&_svg]:size-4', value === 0 && 'opacity-70')}>
      <span aria-hidden className="inline-flex">
        {icon}
      </span>
      {label}
      <span className="font-semibold text-fg">{formatInt(value)}</span>
    </span>
  )
}
