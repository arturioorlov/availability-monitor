import { ChevronDown, ListX, RotateCcw } from 'lucide-react'
import { useId, useState } from 'react'

import { useRuns } from '@/api/hooks'
import { RUN_STATUSES, type Run, type RunStatus } from '@/api/types'
import { Button } from '@/components/ui/button'
import { FilterBar, FilterField } from '@/components/ui/layout'
import { MultiSelect } from '@/components/ui/multi-select'
import { QueryState } from '@/components/ui/query-state'
import { TableSkeleton } from '@/components/ui/skeleton'
import { DataSparseNotice, EmptyState } from '@/components/ui/states'
import { cn } from '@/lib/cn'
import { formatBytes, formatCount, formatDateTime, formatDayHeading, formatDayMonth, formatDurationSeconds, formatInt, formatTime } from '@/lib/format'
import { useNow, useSearchParamList } from '@/lib/hooks'
import { RUN_STATUS_LABELS, RUN_TRIGGER_LABELS, runStatusTone } from '@/lib/i18n'

import { groupRunsByDay, runIssueCount, runsSpanHours } from './collection-model'
import { SignalBadge, SignalDot } from './signal'

/** Page size of the log; the default page is shared with the sources table (same query key). */
export const RUNS_PAGE = 50
const MAX_LIMIT = 500

const RUNS: [string, string, string] = ['запуск', 'запуска', 'запусков']
const WARNINGS: [string, string, string] = ['предупреждение', 'предупреждения', 'предупреждений']

const isRunStatus = (v: string): v is RunStatus => (RUN_STATUSES as readonly string[]).includes(v)

export function RunsLog({ sourceKeys }: { sourceKeys: readonly string[] | undefined }) {
  const now = useNow(60_000)
  const [sourceParam, setSourceParam] = useSearchParamList('source')
  const [statusParam, setStatusParam] = useSearchParamList('status')
  const [limit, setLimit] = useState(RUNS_PAGE)

  // Unknown keys in a shared link would make the API answer 404; drop them once sources are known.
  const sources = sourceKeys ? sourceParam.filter((k) => sourceKeys.includes(k)) : sourceParam
  const statuses = statusParam.filter(isRunStatus)
  const activeCount = (sources.length ? 1 : 0) + (statuses.length ? 1 : 0)

  const runs = useRuns({
    source: sources.length ? sources : undefined,
    status: statuses.length ? statuses : undefined,
    limit,
  })

  const setSources = (next: string[]) => {
    setLimit(RUNS_PAGE)
    setSourceParam(next)
  }
  const setStatuses = (next: string[]) => {
    setLimit(RUNS_PAGE)
    setStatusParam(next)
  }
  const reset = () => {
    setLimit(RUNS_PAGE)
    setSourceParam([])
    setStatusParam([])
  }

  const page = runs.data
  // keepPreviousData: a bigger limit keeps the old page on screen while the next rows load.
  const loadingMore = Boolean(page && runs.isPlaceholderData && page.limit < limit)

  return (
    <div className="space-y-4">
      <FilterBar
        activeCount={activeCount}
        onReset={reset}
        summary={
          page
            ? page.items.length < page.total
              ? `${formatInt(page.items.length)} из ${formatCount(page.total, RUNS)}`
              : formatCount(page.total, RUNS)
            : undefined
        }
      >
        <FilterField label="Источник">
          <MultiSelect
            aria-label="Источник"
            allLabel="Все источники"
            size="sm"
            value={sources}
            onValueChange={setSources}
            options={(sourceKeys ?? []).map((k) => ({ value: k, label: k }))}
          />
        </FilterField>
        <FilterField label="Статус">
          <MultiSelect
            aria-label="Статус"
            allLabel="Все статусы"
            size="sm"
            value={statuses}
            onValueChange={setStatuses}
            options={RUN_STATUSES.map((s) => ({
              value: s,
              label: RUN_STATUS_LABELS[s],
              icon: <SignalDot tone={runStatusTone(s)} />,
            }))}
          />
        </FilterField>
      </FilterBar>

      <QueryState
        query={runs}
        skeleton={
          <div className="rounded-xl border border-line bg-surface" role="status" aria-label="Загрузка журнала">
            <TableSkeleton rows={8} columns={5} />
          </div>
        }
        isEmpty={(d) => d.items.length === 0}
        empty={
          <div className="rounded-xl border border-line bg-surface">
            {activeCount ? (
              <EmptyState
                icon={ListX}
                title="Нет запусков под эти фильтры"
                description="Попробуйте другой источник или статус."
                action={
                  <Button size="sm" onClick={reset}>
                    <RotateCcw aria-hidden />
                    Сбросить фильтры
                  </Button>
                }
              />
            ) : (
              <EmptyState
                title="Запусков ещё не было"
                description="Планировщик запустит источники по расписанию. Можно не ждать — нажмите «Запустить сейчас» у нужного источника."
              />
            )}
          </div>
        }
      >
        {(data, { stale }) => {
          const allLoaded = data.items.length >= data.total
          const sparse = activeCount === 0 && allLoaded && runsSpanHours(data.items) < 24
          const oldest = data.items.at(-1)?.started_at
          return (
            <div className="space-y-5">
              {sparse && oldest && (
                <DataSparseNotice variant="inline">
                  {`Журнал только начинает заполняться: первый запуск был ${formatDayMonth(oldest)} в ${formatTime(oldest)}. Через пару дней здесь будет видно, какие источники работают стабильно.`}
                </DataSparseNotice>
              )}
              <div className={cn('space-y-5 transition-opacity duration-200', stale && !loadingMore && 'opacity-60')}>
                {groupRunsByDay(data.items).map((day, i, days) => (
                  <section key={day.key} aria-label={formatDayHeading(day.date, now)}>
                    <h3 className="mb-2 flex items-baseline gap-2 text-[13px] font-medium text-fg-2">
                      {formatDayHeading(day.date, now)}
                      {/* the oldest loaded day may be cut by the page limit: no count there */}
                      {(allLoaded || i < days.length - 1) && (
                        <span className="num text-xs font-normal text-fg-3">{formatCount(day.runs.length, RUNS)}</span>
                      )}
                    </h3>
                    <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
                      {day.runs.map((run) => (
                        <RunRow key={run.id} run={run} />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
              {!allLoaded && (
                <div className="flex flex-wrap items-center gap-3">
                  {limit < MAX_LIMIT ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={loadingMore}
                      onClick={() => setLimit((l) => Math.min(l + RUNS_PAGE, MAX_LIMIT))}
                    >
                      Показать ещё
                    </Button>
                  ) : (
                    <p className="text-xs text-fg-3">Показаны последние {formatInt(MAX_LIMIT)} запусков — сузьте фильтры, чтобы найти более старые.</p>
                  )}
                </div>
              )}
            </div>
          )
        }}
      </QueryState>
    </div>
  )
}

/**
 * Success is the rule here — 50 identical green «Успешно» chips were a wall of sameness in which the
 * one row worth spotting had nothing to stand out against. A success is a dot; a chip means "look".
 */
function RunStatusMark({ status, tone, running }: { status: RunStatus; tone: ReturnType<typeof runStatusTone>; running: boolean }) {
  if (status === 'ok') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-fg-3">
        <SignalDot tone="success" />
        <span className="sr-only">{RUN_STATUS_LABELS.ok}</span>
      </span>
    )
  }
  return <SignalBadge tone={tone} label={RUN_STATUS_LABELS[status]} spinning={running} />
}

function RunRow({ run }: { run: Run }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const tone = runStatusTone(run.status)
  const warnings = run.warnings ?? []
  const issues = runIssueCount(run)
  const running = run.status === 'running'

  const meta = [
    running ? 'идёт…' : formatDurationSeconds(run.duration_s),
    running ? '—' : formatCount(run.listings_count, ['позиция', 'позиции', 'позиций']),
    formatCount(run.requests_count, ['запрос', 'запроса', 'запросов']),
    formatBytes(run.bytes_total),
  ]

  const toggle =
    issues > 0 ? (
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={panelId}
        className={cn(
          'focus-ring pressable inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium hover:bg-surface-2',
          warnings.length ? 'text-reserve' : 'text-danger',
        )}
      >
        {warnings.length ? formatCount(warnings.length, WARNINGS) : 'Ошибка'}
        <ChevronDown className={cn('size-3.5 transition-transform duration-200', open && 'rotate-180')} aria-hidden />
      </button>
    ) : null

  return (
    <li className="px-4 py-3 sm:px-5">
      {/* Phones and narrow desktops: two lines */}
      <div className="xl:hidden">
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 truncate text-sm">
            <time dateTime={run.started_at} title={formatDateTime(run.started_at)} className="num text-fg-3">
              {formatTime(run.started_at)}
            </time>{' '}
            <span className="font-medium text-fg">{run.source_key}</span>
          </p>
          <RunStatusMark status={run.status} tone={tone} running={running} />
        </div>
        <div className="mt-1 flex items-center justify-between gap-3">
          <p className="num min-w-0 truncate text-xs text-fg-3">
            {run.trigger !== 'schedule' ? `${RUN_TRIGGER_LABELS[run.trigger]} · ` : ''}
            {meta.join(' · ')}
          </p>
          {toggle}
        </div>
      </div>

      {/* Wide desktop (≥1280px): aligned columns */}
      {/* Wide desktop (≥1280px): aligned columns that SPAN the table. A fixed action track left a
          ~150px empty gutter on every row, and a fixed status track left a second gap beside the dot;
          the status mark now sits with the source name (as in the Источники table above) and the
          disclosure shares the trailing cell, so the last real column takes the slack. */}
      <div className="hidden items-center gap-4 xl:grid xl:grid-cols-[3rem_minmax(0,1.6fr)_4.5rem_6.5rem_minmax(0,1fr)]">
        <time dateTime={run.started_at} title={formatDateTime(run.started_at)} className="num text-[13px] text-fg-3">
          {formatTime(run.started_at)}
        </time>
        <span className="flex min-w-0 items-center gap-2.5 text-sm">
          <RunStatusMark status={run.status} tone={tone} running={running} />
          <span className="truncate font-medium text-fg">{run.source_key}</span>
          {/* «по расписанию» on every one of 50 rows said nothing; the exception is what matters. */}
          {run.trigger !== 'schedule' && (
            <span className="shrink-0 text-fg-3">· {RUN_TRIGGER_LABELS[run.trigger].toLowerCase()}</span>
          )}
        </span>
        <span className="num text-right text-[13px] text-fg-2">{meta[0]}</span>
        <span className="num text-right text-[13px] text-fg-2">{meta[1]}</span>
        <span className="num flex min-w-0 items-center justify-end gap-3 text-right text-[13px] text-fg-2">
          <span className="truncate">
            {meta[2]}
            <span className="text-fg-3"> · {meta[3]}</span>
          </span>
          {toggle}
        </span>
      </div>

      {run.error_text && !open && (
        <p className="mt-1.5 line-clamp-1 break-words text-xs text-danger xl:pl-[calc(3rem+1rem)]">{run.error_text}</p>
      )}

      {issues > 0 && (
        <div
          id={panelId}
          className={cn(
            'grid transition-[grid-template-rows] duration-200 ease-out',
            open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
          )}
          inert={!open}
        >
          <div className="min-h-0 overflow-hidden">
            <div className="mt-2.5 space-y-2 rounded-lg border border-line bg-inset px-3 py-2.5 text-xs leading-5 xl:ml-[calc(3rem+1rem)]">
              {run.error_text && (
                <p className="break-words text-danger">
                  <span className="font-medium">Ошибка: </span>
                  {run.error_text}
                </p>
              )}
              {warnings.length > 0 && (
                <ul className="list-disc space-y-1 pl-4 text-fg-2 marker:text-fg-4">
                  {warnings.map((w, i) => (
                    <li key={i} className="break-words">
                      {w}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[11px] text-fg-3">Текст сборщика, как есть · запуск №{run.id}</p>
            </div>
          </div>
        </div>
      )}
    </li>
  )
}
