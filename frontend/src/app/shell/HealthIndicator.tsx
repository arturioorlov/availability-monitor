import { Link } from 'react-router-dom'

import { useHealth } from '@/api/hooks'
import type { Health } from '@/api/types'
import { Tooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/cn'
import { formatRelative, formatCount } from '@/lib/format'
import { useNow } from '@/lib/hooks'
import { HEALTH_LABELS } from '@/lib/i18n'

type HealthTone = 'ok' | 'warn' | 'bad' | 'pending'

export interface HealthSummary {
  tone: HealthTone
  label: string
  /** Detail lines for the tooltip. */
  details: string[]
  lastRunAt: string | null
  failingSources: number
}

const FAILING = new Set(['failed', 'blocked', 'partial', 'anomaly'])

export function summarizeHealth(health: Health | undefined, isError: boolean, now: Date = new Date()): HealthSummary {
  if (isError) {
    return { tone: 'bad', label: 'Нет связи с сервером', details: ['Не удалось обновить статус. Последние данные могут быть устаревшими.'], lastRunAt: null, failingSources: 0 }
  }
  if (!health) {
    return isError
      ? { tone: 'bad', label: 'Нет связи с сервером', details: ['Статус сбора неизвестен'], lastRunAt: null, failingSources: 0 }
      : { tone: 'pending', label: 'Проверка сбора…', details: [], lastRunAt: null, failingSources: 0 }
  }
  const checkedAt = Date.parse(health.checked_at)
  if (!Number.isFinite(checkedAt) || Math.abs(now.getTime() - checkedAt) > 5 * 60_000) {
    return { tone: 'warn', label: 'Статус сбора устарел', details: ['Нет свежего подтверждения работоспособности.'], lastRunAt: null, failingSources: 0 }
  }
  const enabled = health.sources.filter((s) => s.enabled)
  const failing = enabled.filter((s) => s.last_run_status && FAILING.has(s.last_run_status)).length
  const lastRunAt =
    enabled
      .map((s) => s.last_run_at)
      .filter((t): t is string => Boolean(t))
      .sort()
      .at(-1) ?? null
  const details: string[] = []
  details.push(
    health.scheduler_alive
      ? `Планировщик работает${health.scheduler_heartbeat_at ? `, пульс ${formatRelative(health.scheduler_heartbeat_at, now)}` : ''}`
      : 'Планировщик не отвечает',
  )
  if (!health.db_ok) details.push('База данных недоступна')
  if (enabled.length) {
    details.push(
      failing
        ? `С ошибками: ${failing} из ${formatCount(enabled.length, ['источника', 'источников', 'источников'])}`
        : `Все ${formatCount(enabled.length, ['источник', 'источника', 'источников'])} без ошибок`,
    )
  }
  if (lastRunAt) details.push(`Последний сбор ${formatRelative(lastRunAt, now)}`)
  const tone: HealthTone = health.status === 'ok' ? (failing ? 'warn' : 'ok') : health.status === 'degraded' ? 'warn' : 'bad'
  const label = tone === 'warn' && health.status === 'ok' ? 'Сбор с ошибками' : HEALTH_LABELS[health.status]
  return { tone, label, details, lastRunAt, failingSources: failing }
}

const DOT: Record<HealthTone, string> = {
  ok: 'bg-available',
  warn: 'bg-reserve',
  bad: 'bg-danger',
  pending: 'bg-unknown',
}

export function HealthDot({ tone, className }: { tone: HealthTone; className?: string }) {
  return (
    <span className={cn('relative inline-flex size-2 shrink-0', className)} aria-hidden>
      {tone === 'bad' && <span className={cn('absolute inset-0 animate-pulse-dot rounded-full opacity-60', DOT[tone])} />}
      <span className={cn('relative inline-block size-2 rounded-full', DOT[tone])} />
    </span>
  )
}

export interface HealthIndicatorProps {
  /** 'full': dot + label + last run (sidebar); 'dot': icon-sized link (mobile header). */
  variant?: 'full' | 'dot'
  className?: string
}

/** Source-health status from /api/health; links to /collection. */
export function HealthIndicator({ variant = 'full', className }: HealthIndicatorProps) {
  const health = useHealth()
  const now = useNow(30_000)
  const s = summarizeHealth(health.data, health.isError, now)
  const tooltip = s.details.length ? (
    <div className="space-y-0.5">
      <p className="font-medium">{s.label}</p>
      {s.details.map((d) => (
        <p key={d} className="text-fg-3">
          {d}
        </p>
      ))}
    </div>
  ) : null

  if (variant === 'dot') {
    return (
      <Tooltip content={tooltip} side="bottom">
        <Link
          to="/collection"
          aria-label={`${s.label}. Открыть «Сбор данных»`}
          className={cn('focus-ring pressable grid size-9 place-items-center rounded-lg hover:bg-surface-2', className)}
        >
          <HealthDot tone={s.tone} />
        </Link>
      </Tooltip>
    )
  }

  return (
    <Tooltip content={tooltip} side="right" align="end">
      <Link
        to="/collection"
        className={cn(
          'focus-ring flex min-w-0 items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors hover:bg-surface-2',
          className,
        )}
      >
        <HealthDot tone={s.tone} />
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[13px] font-medium text-fg-2">{s.label}</span>
          <span className="num block truncate text-xs text-fg-3">
            {s.lastRunAt ? `сбор ${formatRelative(s.lastRunAt, now)}` : health.isPending ? '…' : 'нет запусков'}
          </span>
        </span>
      </Link>
    </Tooltip>
  )
}
