import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import type { ApiError } from '@/api/client'
import type { Health, Source } from '@/api/types'
import { Skeleton } from '@/components/ui/skeleton'
import { Callout } from '@/components/ui/states'
import { cn } from '@/lib/cn'
import { EMPTY, formatCount, formatRelative } from '@/lib/format'
import { useNow } from '@/lib/hooks'

import { schedulerHealth, sourceStatus, summarizeSources, type SourcesSummary } from './collection-model'
import { SIGNAL_TEXT, SignalDot } from './signal'

const SOURCES: [string, string, string] = ['источник', 'источника', 'источников']

export interface SchedulerSummaryProps {
  health: UseQueryResult<Health, ApiError>
  sources: Source[] | undefined
  sourcesPending: boolean
}

/** Health band: scheduler heartbeat, source health, last and next run — plus callouts when something is wrong. */
export function SchedulerSummary({ health, sources, sourcesPending }: SchedulerSummaryProps) {
  const now = useNow(10_000)
  const scheduler = schedulerHealth(health.data, health.isError ? health.error : null, now)
  const summary = sources ? summarizeSources(sources) : null

  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 overflow-hidden rounded-xl border border-line bg-surface xl:grid-cols-4">
        <Cell label="Планировщик" loading={scheduler.state === 'pending'}>
          <span className="flex min-w-0 items-center gap-2">
            <SignalDot tone={scheduler.tone} pulse={scheduler.tone === 'danger'} />
            <span className="truncate" title={scheduler.label}>{scheduler.short}</span>
          </span>
          <Hint>{scheduler.detail || EMPTY}</Hint>
        </Cell>
        <Cell label="Источники" loading={sourcesPending}>
          {summary ? <SourcesValue summary={summary} /> : <span className="text-fg-3">{EMPTY}</span>}
        </Cell>
        <Cell label="Последний сбор" loading={sourcesPending}>
          {summary?.last ? (
            <>
              <time dateTime={summary.last.at} className="block truncate">
                {formatRelative(summary.last.at, now)}
              </time>
              <Hint>
                {summary.last.source.key} · {sourceStatus(summary.last.source).label.toLowerCase()}
              </Hint>
            </>
          ) : (
            <>
              <span className="text-fg-3">{EMPTY}</span>
              <Hint>{summary ? 'запусков ещё не было' : 'нет данных'}</Hint>
            </>
          )}
        </Cell>
        <Cell label="Следующий запуск" loading={sourcesPending}>
          <NextValue summary={summary} now={now} />
        </Cell>
      </dl>

      {(scheduler.state === 'stale' || scheduler.state === 'stopped') && (
        <Callout tone="warning" title={scheduler.label}>
          Новые данные не собираются, пока планировщик не вернётся ({scheduler.detail}). Ручные запуски встанут в очередь и
          выполнятся после его перезапуска — проверьте процесс планировщика на сервере.
          {/* Said once here instead of repeated identically under «Следующий» on 8 of 10 rows. */}
          {summary && summary.dueNow > 0 && (
            <>
              {' '}
              Сейчас {formatCount(summary.dueNow, ['источник ждёт', 'источника ждут', 'источников ждут'])} своей очереди.
            </>
          )}
        </Callout>
      )}
      {scheduler.state === 'down' && (
        <Callout tone="danger" title="База данных недоступна">
          Сервер отвечает, но не может прочитать базу. Сбор и обновление дашборда остановлены.
        </Callout>
      )}
      {summary && summary.failing.length > 0 && (
        <Callout tone="danger" title={`Ошибки сбора: ${summary.failing.map((s) => s.key).join(', ')}`}>
          {summary.failing
            .map((s) =>
              s.consecutive_failures > 1
                ? `${s.key} — ${formatCount(s.consecutive_failures, ['ошибка', 'ошибки', 'ошибок'])} подряд`
                : `${s.key} — последний запуск с ошибкой`,
            )
            .join('; ')}
          . Планировщик повторит запуск сам; подробности — в журнале ниже.
        </Callout>
      )}
    </div>
  )
}

function SourcesValue({ summary }: { summary: SourcesSummary }) {
  const problems = summary.failing.length + summary.warning.length
  return (
    <>
      {/* wraps between the figure and «без ошибок» on phones instead of cutting it (tiles are 2 per row) */}
      <span className="block sm:truncate">
        <span className="whitespace-nowrap">
          {summary.healthy} из {summary.enabled}
        </span>
        <span className="whitespace-nowrap text-base font-normal text-fg-3"> без ошибок</span>
      </span>
      <Hint>
        {summary.failing.length > 0 ? (
          <span className={SIGNAL_TEXT.danger}>с ошибками: {summary.failing.map((s) => s.key).join(', ')}</span>
        ) : summary.warning.length > 0 ? (
          <span>с предупреждениями: {summary.warning.map((s) => s.key).join(', ')}</span>
        ) : problems === 0 && summary.enabled > 0 ? (
          summary.disabled > 0 ? `отключено: ${summary.disabled}` : `все ${formatCount(summary.enabled, SOURCES)} в порядке`
        ) : (
          'нет включённых источников'
        )}
      </Hint>
    </>
  )
}

function NextValue({ summary, now }: { summary: SourcesSummary | null; now: Date }) {
  if (!summary) return <span className="text-fg-3">{EMPTY}</span>
  if (summary.running.length > 0) {
    return (
      <>
        <span className="block truncate">Идёт сбор</span>
        <Hint>{summary.running.map((s) => s.key).join(', ')}</Hint>
      </>
    )
  }
  const queued = summary.requested.map((s) => s.key)
  if (!summary.next) {
    return (
      <>
        <span className="text-fg-3">{EMPTY}</span>
        <Hint>{queued.length ? `в очереди: ${queued.join(', ')}` : 'расписание не задано'}</Hint>
      </>
    )
  }
  const at = new Date(summary.next.at)
  const soon = at.getTime() <= now.getTime()
  return (
    <>
      <time dateTime={summary.next.at} className="block truncate">
        {soon ? 'сейчас' : formatRelative(at, now)}
      </time>
      <Hint>
        {queued.length ? `в очереди: ${queued.join(', ')}` : summary.next.source.key}
        {summary.peakActive ? ' · пиковый режим' : ''}
      </Hint>
    </>
  )
}

function Cell({ label, loading, children }: { label: string; loading?: boolean; children: ReactNode }) {
  return (
    <div
      className={cn(
        'min-w-0 border-line px-4 py-3.5 sm:px-5 sm:py-4',
        'odd:border-r [&:nth-child(-n+2)]:border-b xl:[&:nth-child(-n+2)]:border-b-0 xl:[&:not(:last-child)]:border-r',
      )}
    >
      <dt className="truncate text-[13px] leading-5 text-fg-3">{label}</dt>
      <dd className="mt-1 min-w-0 text-base font-semibold tracking-[-0.01em] text-fg sm:text-lg xl:text-xl">
        {loading ? (
          <div className="space-y-2 py-0.5" aria-hidden>
            <Skeleton className="h-5 w-28" />
            <Skeleton className="h-3 w-32" />
          </div>
        ) : (
          children
        )}
      </dd>
    </div>
  )
}

function Hint({ children }: { children: ReactNode }) {
  return <span className="num mt-0.5 block text-xs font-normal leading-5 tracking-normal text-fg-3 sm:truncate">{children}</span>
}
