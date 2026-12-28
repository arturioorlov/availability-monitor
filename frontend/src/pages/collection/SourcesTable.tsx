import { CircleSlash2, Clock, Play, TriangleAlert } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'

import type { Run, RunStatus, Source } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { RelativeTime } from '@/components/ui/relative-time'
import { ResponsiveTable, type ColumnDef } from '@/components/ui/table'
import { Tooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/cn'
import { EMPTY, formatBytes, formatCount, formatDateTime, formatDurationSeconds, formatInt, formatIntervalMinutes, formatRelative } from '@/lib/format'
import { useIsDesktop, useNow } from '@/lib/hooks'
import { ADAPTER_LABELS, RUN_TRIGGER_LABELS } from '@/lib/i18n'

import {
  dueReasonLabel,
  intervalInfo,
  runButtonState,
  sourceStatus,
  summaryDurationSeconds,
} from './collection-model'
import { SignalBadge, SignalDot } from './signal'

const FACILITIES: [string, string, string] = ['площадка', 'площадки', 'площадок']
const PROBLEM: ReadonlySet<RunStatus> = new Set(['failed', 'blocked', 'anomaly'])

export interface SourcesTableProps {
  sources: readonly Source[]
  lastRuns: ReadonlyMap<string, Run>
  onRunNow: (source: Source) => void
  /** Quiet hours shared by all sources (shown once in the section description, not per row). */
  commonQuietHours?: string | null
  /**
   * A «Следующий» reason the page already states at the top (e.g. «Пора, ждёт планировщика» while the
   * scheduler is down). It repeated identically on 8 of 10 rows, which is texture, not information.
   */
  suppressedReason?: string | null
  stale?: boolean
}

type SourceSortKey = 'source' | 'last' | 'next' | 'interval' | 'failures' | 'requests' | 'action'

export function SourcesTable({ sources, lastRuns, onRunNow, commonQuietHours = null, suppressedReason = null, stale }: SourcesTableProps) {
  const now = useNow(30_000)
  const isDesktop = useIsDesktop()

  const columns = useMemo<ColumnDef<Source, SourceSortKey>[]>(
    () => [
      {
        id: 'source',
        header: 'Источник',
        sortValue: (s) => s.key,
        className: 'min-w-[14rem]',
        cell: (s) => <SourceName source={s} withStatus />,
      },
      {
        id: 'last',
        header: 'Последний запуск',
        sortValue: (s) => (s.last_run ? Date.parse(s.last_run.started_at) : null),
        cell: (s) => <LastRun source={s} run={lastRuns.get(s.key)} now={now} />,
      },
      {
        id: 'next',
        header: 'Следующий',
        sortValue: (s) => (s.enabled && s.next_due_at ? Date.parse(s.next_due_at) : null),
        cell: (s) => <NextRun source={s} now={now} suppressedReason={suppressedReason} />,
      },
      {
        id: 'interval',
        header: 'Интервал',
        sortValue: (s) => s.current_interval_min,
        cell: (s) => <Interval source={s} commonQuietHours={commonQuietHours} />,
      },
      {
        id: 'failures',
        header: (
          <>
            Ошибок<span className="sr-only"> подряд</span>
          </>
        ),
        align: 'right',
        sortValue: (s) => s.consecutive_failures,
        cell: (s) => <Failures count={s.consecutive_failures} />,
      },
      {
        id: 'requests',
        header: 'Запросов',
        align: 'right',
        sortValue: (s) => lastRuns.get(s.key)?.requests_count ?? null,
        cell: (s) => <Requests run={lastRuns.get(s.key)} />,
      },
      {
        id: 'action',
        header: <span className="sr-only">Действия</span>,
        align: 'right',
        // Below 1280px the table scrolls sideways; keep the action in view.
        className: 'sticky right-0 bg-surface max-xl:border-l max-xl:border-line',
        headClassName: 'sticky right-0 bg-surface max-xl:border-l max-xl:border-line',
        cell: (s) => <RunNowButton source={s} onRunNow={onRunNow} />,
      },
    ],
    [lastRuns, now, onRunNow, commonQuietHours, suppressedReason],
  )

  return (
    <ResponsiveTable
      data={sources}
      columns={columns}
      getRowKey={(s) => s.key}
      stale={stale}
      caption="Источники данных: статус, последний и следующий запуск, интервал, ошибки и запросы"
      className={isDesktop ? 'rounded-xl border border-line bg-surface' : undefined}
      rowClassName="group/row"
      renderMobileCard={(s) => {
        const run = lastRuns.get(s.key)
        return (
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <SourceName source={s} />
              <SourceStatusBadges source={s} />
            </div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5 text-[13px]">
              <MobileField label="Последний запуск">
                <LastRun source={s} run={run} now={now} />
              </MobileField>
              <MobileField label="Следующий">
                <NextRun source={s} now={now} suppressedReason={suppressedReason} />
              </MobileField>
              <MobileField label="Интервал">
                <Interval source={s} commonQuietHours={commonQuietHours} />
              </MobileField>
              <MobileField label="Ошибок подряд · запросов">
                <span className="flex items-baseline gap-1.5">
                  <Failures count={s.consecutive_failures} />
                  <span className="text-fg-4">·</span>
                  <Requests run={run} inline />
                </span>
              </MobileField>
            </dl>
            <RunNowButton source={s} onRunNow={onRunNow} fullWidth />
          </div>
        )
      }}
    />
  )
}

function MobileField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-fg-3">{label}</dt>
      <dd className="num mt-0.5 min-w-0 text-fg">{children}</dd>
    </div>
  )
}

function SourceName({ source, withStatus }: { source: Source; withStatus?: boolean }) {
  const status = sourceStatus(source)
  const adapter = ADAPTER_LABELS[source.adapter] ?? source.adapter
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <SignalDot tone={status.tone} pulse={source.last_run?.status === 'running'} className="mt-[7px]" />
      <div className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <p className="truncate font-medium text-fg">{source.key}</p>
          {withStatus && <SourceStatusBadges source={source} />}
        </div>
        <p className="mt-0.5 truncate text-xs text-fg-3" title={source.facility_keys.join(', ')}>
          {adapter} · {formatCount(source.facility_keys.length, FACILITIES)}
        </p>
      </div>
    </div>
  )
}

/**
 * Exceptions only. Every row carried a status dot AND an identical green «Успешно» chip — double
 * encoding with zero variance, so the eye had nothing to land on. The dot still shows the OK state;
 * a chip now means "look here".
 */
function SourceStatusBadges({ source }: { source: Source }) {
  const status = sourceStatus(source)
  const running = source.last_run?.status === 'running'
  if (status.tone === 'success' && !running) return null
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
      <SignalBadge tone={status.tone} label={status.label} spinning={running} />
    </span>
  )
}

function LastRun({ source, run, now }: { source: Source; run: Run | undefined; now: Date }) {
  const last = source.last_run
  if (!last) return <span className="text-fg-3">ещё не было</span>
  const duration = run?.duration_s ?? summaryDurationSeconds(last)
  const failedSinceOk = Boolean(source.last_ok_at) && source.last_ok_at !== last.started_at && PROBLEM.has(last.status)
  return (
    <div className="min-w-0 leading-tight">
      <RelativeTime value={last.started_at} className="whitespace-nowrap text-fg" />
      <p className="mt-0.5 truncate text-xs text-fg-3">
        {failedSinceOk ? (
          <>
            успешный{' '}
            <time dateTime={source.last_ok_at ?? undefined} title={formatDateTime(source.last_ok_at, now)}>
              {formatRelative(source.last_ok_at, now)}
            </time>
          </>
        ) : last.status === 'running' ? (
          'идёт сейчас'
        ) : (
          <>
            {last.trigger !== 'schedule' ? `${RUN_TRIGGER_LABELS[last.trigger].toLowerCase()} · ` : ''}
            {duration != null ? formatDurationSeconds(duration) : EMPTY}
          </>
        )}
      </p>
    </div>
  )
}

function NextRun({ source, now, suppressedReason }: { source: Source; now: Date; suppressedReason?: string | null }) {
  const full = dueReasonLabel(source)
  const reason = full && full === suppressedReason ? null : full
  if (!source.enabled) return <span className="text-fg-3">{full}</span>
  const at = source.next_due_at ? new Date(source.next_due_at) : null
  const text = source.run_requested
    ? 'в очереди'
    : source.due_now || (at && at.getTime() <= now.getTime())
      ? 'сейчас'
      : at
        ? formatRelative(at, now)
        : EMPTY
  return (
    <div className="min-w-0 leading-tight">
      {at && !source.run_requested ? (
        <time dateTime={source.next_due_at ?? undefined} title={formatDateTime(at, now)} className="whitespace-nowrap text-fg">
          {text}
        </time>
      ) : (
        <span className="whitespace-nowrap text-fg">{text}</span>
      )}
      {reason && <p className="mt-0.5 truncate text-xs text-fg-3">{reason}</p>}
    </div>
  )
}

function Interval({ source, commonQuietHours }: { source: Source; commonQuietHours: string | null }) {
  const info = intervalInfo(source)
  const detail = [
    info.hasPeak ? (info.peakActive ? `обычно ${formatIntervalMinutes(info.base)}` : `в пик ${formatIntervalMinutes(info.peak)}`) : 'без пикового режима',
    info.quietHours && info.quietHours !== commonQuietHours ? `тихо ${info.quietHours}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const title = [
    `Обычный интервал: ${formatIntervalMinutes(info.base)}`,
    info.hasPeak ? `В пик (28-е – 3-е число): ${formatIntervalMinutes(info.peak)}` : 'Пиковый интервал не отличается',
    info.quietHours ? `Тихие часы: ${info.quietHours}, запусков нет` : 'Без тихих часов',
  ].join('. ')
  return (
    <div className="min-w-0 leading-tight" title={title}>
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-fg">
        каждые {formatIntervalMinutes(info.current)}
        {info.peakActive && (
          <Badge variant="accent" size="sm">
            пик
          </Badge>
        )}
      </span>
      {detail && <p className="mt-0.5 truncate text-xs text-fg-3">{detail}</p>}
    </div>
  )
}

function Failures({ count }: { count: number }) {
  if (count <= 0) return <span className="text-fg-3">0</span>
  return (
    <span className="inline-flex items-center gap-1 font-medium text-danger">
      <TriangleAlert className="size-3.5" aria-hidden />
      {formatInt(count)}
    </span>
  )
}

function Requests({ run, inline }: { run: Run | undefined; inline?: boolean }) {
  if (!run) return <span className="text-fg-3">{EMPTY}</span>
  if (inline) return <span className="text-fg">{formatInt(run.requests_count)}</span>
  return (
    <div className="leading-tight">
      <span className="text-fg">{formatInt(run.requests_count)}</span>
      <p className="mt-0.5 whitespace-nowrap text-xs text-fg-3">{formatBytes(run.bytes_total)}</p>
    </div>
  )
}

const RUN_BUTTON_HINT = {
  ready: null,
  requested: 'Запуск уже в очереди — планировщик возьмёт его на ближайшем такте',
  running: 'Источник собирает данные прямо сейчас',
  disabled: 'Источник отключён в настройках',
} as const

/**
 * Desktop: a 32px icon-only control that reaches full opacity on row hover/focus, so ten identical
 * bordered buttons stop being the visual anchor of the table. Mobile keeps a labelled ghost button.
 */
function RunNowButton({ source, onRunNow, fullWidth }: { source: Source; onRunNow: (s: Source) => void; fullWidth?: boolean }) {
  const state = runButtonState(source)
  const label = state === 'ready' ? 'Запустить сейчас' : state === 'requested' ? 'Запрошено' : state === 'running' ? 'Идёт сбор' : 'Отключён'
  const hint = RUN_BUTTON_HINT[state]
  const icon = state === 'ready' ? <Play aria-hidden /> : state === 'requested' ? <Clock aria-hidden /> : <CircleSlash2 aria-hidden />
  const aria = state === 'ready' ? `Запустить сейчас: ${source.key}` : `${label}: ${source.key}`
  const button = fullWidth ? (
    <Button
      size="sm"
      variant="ghost"
      className={cn('w-full justify-center border border-line', state !== 'ready' && 'cursor-default text-fg-3 hover:bg-transparent')}
      // aria-disabled instead of disabled keeps the button focusable so keyboard users get the hint
      aria-disabled={state !== 'ready' || undefined}
      onClick={() => state === 'ready' && onRunNow(source)}
      aria-label={aria}
    >
      {icon}
      {label}
    </Button>
  ) : (
    <Button
      size="icon-sm"
      variant="ghost"
      // A bare glyph at 45% opacity in an unlabelled column measured ~#5A5F63 — near invisible, and
      // ambiguous against the big «Запустить все». It now reads as a control at rest and becomes a
      // bordered ghost button on row hover/focus.
      className={cn(
        'border border-transparent text-fg-3 opacity-75 transition group-hover/row:border-line-strong group-hover/row:text-fg group-hover/row:opacity-100',
        'focus-visible:opacity-100',
        state !== 'ready' && 'cursor-default hover:bg-transparent group-hover/row:border-line',
      )}
      aria-disabled={state !== 'ready' || undefined}
      onClick={() => state === 'ready' && onRunNow(source)}
      aria-label={aria}
    >
      {icon}
    </Button>
  )
  return <Tooltip content={hint ?? label}>{button}</Tooltip>
}
