/**
 * Pure logic for /collection: source status and schedule wording, the optimistic "run requested"
 * cache update, scheduler health and the run log grouping. Unit-tested in collection-model.test.ts.
 */
import { isApiError } from '@/api/client'
import type { Health, Run, RunStatus, RunSummary, Source } from '@/api/types'
import { formatRelative, osloDateKey, toDate } from '@/lib/format'
import { RUN_STATUS_LABELS, runStatusTone, type SignalTone } from '@/lib/i18n'

// ---------------------------------------------------------------------------------------------
// Source status
// ---------------------------------------------------------------------------------------------

type SourceLike = Pick<Source, 'enabled' | 'run_requested' | 'last_run' | 'consecutive_failures'>

export interface SourceStatus {
  tone: SignalTone
  label: string
}

/** Status of a source for the dot + badge: disabled / running / last run result / never run. */
export function sourceStatus(source: SourceLike): SourceStatus {
  if (!source.enabled) return { tone: 'neutral', label: 'Отключён' }
  const status = source.last_run?.status
  if (!status) return { tone: 'neutral', label: 'Не запускался' }
  return { tone: runStatusTone(status), label: RUN_STATUS_LABELS[status] ?? status }
}

export type RunButtonState = 'ready' | 'requested' | 'running' | 'disabled'

/** What the «Запустить сейчас» button can do for this source. */
export function runButtonState(source: SourceLike): RunButtonState {
  if (!source.enabled) return 'disabled'
  if (source.last_run?.status === 'running') return 'running'
  if (source.run_requested) return 'requested'
  return 'ready'
}

/** Optimistic cache update for POST /api/sources/{key}/run (and its rollback). */
export function applyRunRequested(sources: Source[] | undefined, key: string, requested: boolean): Source[] | undefined {
  if (!sources) return sources
  let changed = false
  const next = sources.map((s) => {
    if (s.key !== key || s.run_requested === requested) return s
    changed = true
    return { ...s, run_requested: requested }
  })
  return changed ? next : sources
}

/** Scheduler due reasons (backend scheduler.evaluate_due) in Russian. */
export const DUE_REASON_LABELS: Record<string, string> = {
  'quiet hours': 'Тихие часы',
  'never run': 'Ещё не запускался',
  'interval elapsed': 'Пора, ждёт планировщика',
  'retry after failure': 'Повтор после ошибки',
  'not due': 'По расписанию',
}

export function dueReasonLabel(source: Pick<Source, 'enabled' | 'run_requested' | 'due_reason'>): string | null {
  if (!source.enabled) return 'Не запускается'
  if (source.run_requested) return 'Запрошен вручную'
  if (!source.due_reason) return null
  return DUE_REASON_LABELS[source.due_reason] ?? source.due_reason
}

const pad2 = (n: number) => String(n).padStart(2, '0')
const NBSP = String.fromCharCode(160)

export interface IntervalInfo {
  current: number
  base: number
  peak: number
  /** The source has a shorter month-boundary interval. */
  hasPeak: boolean
  /** The backend currently uses the peak interval (Oslo day ≥ 28 or ≤ 3). */
  peakActive: boolean
  /** "23–06" or null. */
  quietHours: string | null
}

export function intervalInfo(
  source: Pick<Source, 'base_interval_min' | 'peak_interval_min' | 'current_interval_min' | 'quiet_start_hour' | 'quiet_end_hour'>,
): IntervalInfo {
  const hasPeak = source.peak_interval_min !== source.base_interval_min
  const { quiet_start_hour: qs, quiet_end_hour: qe } = source
  return {
    current: source.current_interval_min,
    base: source.base_interval_min,
    peak: source.peak_interval_min,
    hasPeak,
    peakActive: hasPeak && source.current_interval_min === source.peak_interval_min,
    quietHours: qs != null && qe != null && qs !== qe ? `${pad2(qs)}–${pad2(qe)}` : null,
  }
}

/** Quiet hours when every enabled source shares them ("23–06"), else null (then each row shows its own). */
export function commonQuietHours(sources: readonly Source[]): string | null {
  const values = new Set(sources.filter((s) => s.enabled).map((s) => intervalInfo(s).quietHours))
  if (values.size !== 1) return null
  return [...values][0] ?? null
}

export function summaryDurationSeconds(run: Pick<RunSummary, 'started_at' | 'finished_at'> | null | undefined): number | null {
  const start = toDate(run?.started_at)
  const end = toDate(run?.finished_at)
  if (!start || !end) return null
  return Math.max(0, (end.getTime() - start.getTime()) / 1000)
}

// ---------------------------------------------------------------------------------------------
// Sources summary
// ---------------------------------------------------------------------------------------------

const FAILED: ReadonlySet<RunStatus> = new Set(['failed', 'blocked'])
const WARN: ReadonlySet<RunStatus> = new Set(['partial', 'anomaly'])

export interface SourcesSummary {
  total: number
  enabled: number
  disabled: number
  /** Enabled sources whose last run failed/was blocked, or with consecutive failures. */
  failing: Source[]
  /** Enabled sources whose last run was partial or anomalous. */
  warning: Source[]
  running: Source[]
  requested: Source[]
  healthy: number
  /** Earliest upcoming scheduled run among enabled sources. */
  next: { source: Source; at: string } | null
  /** Most recent run start among all sources. */
  last: { source: Source; at: string } | null
  /** Enabled sources whose interval has elapsed and that are waiting for the scheduler's next tick. */
  dueNow: number
  peakActive: boolean
}

export function summarizeSources(sources: readonly Source[]): SourcesSummary {
  const enabled = sources.filter((s) => s.enabled)
  const failing = enabled.filter(
    (s) => s.consecutive_failures > 0 || (s.last_run != null && FAILED.has(s.last_run.status)),
  )
  const warning = enabled.filter((s) => !failing.includes(s) && s.last_run != null && WARN.has(s.last_run.status))
  let next: SourcesSummary['next'] = null
  let last: SourcesSummary['last'] = null
  for (const s of enabled) {
    const at = toDate(s.next_due_at)
    if (at && (!next || at.getTime() < Date.parse(next.at))) next = { source: s, at: s.next_due_at as string }
  }
  for (const s of sources) {
    const at = toDate(s.last_run?.started_at)
    if (at && (!last || at.getTime() > Date.parse(last.at))) last = { source: s, at: s.last_run?.started_at as string }
  }
  return {
    total: sources.length,
    enabled: enabled.length,
    disabled: sources.length - enabled.length,
    failing,
    warning,
    running: enabled.filter((s) => s.last_run?.status === 'running'),
    requested: enabled.filter((s) => s.run_requested),
    healthy: enabled.length - failing.length - warning.length,
    dueNow: enabled.filter((s) => s.due_now && !s.run_requested && s.last_run?.status !== 'running').length,
    next,
    last,
    peakActive: enabled.some((s) => intervalInfo(s).peakActive),
  }
}

// ---------------------------------------------------------------------------------------------
// Scheduler health
// ---------------------------------------------------------------------------------------------

export type SchedulerState = 'ok' | 'stale' | 'stopped' | 'down' | 'unreachable' | 'pending'

export interface SchedulerHealth {
  state: SchedulerState
  tone: SignalTone
  label: string
  /** Short form for the summary cell (the cell caption already says «Планировщик»). */
  short: string
  /** "пульс 12 с назад" / "последний пульс вчера, 14:28" / explanation. */
  detail: string
}

/** Heartbeat age in words; seconds matter here (the scheduler beats about every minute). */
export function heartbeatText(at: string | null | undefined, now: Date): string | null {
  const d = toDate(at)
  if (!d) return null
  const seconds = Math.round((now.getTime() - d.getTime()) / 1000)
  if (seconds < 5) return 'только что'
  if (seconds < 60) return `${seconds}${NBSP}с назад`
  return formatRelative(d, now)
}

/**
 * `error` is the health query error (null when fine). A network failure means the server is
 * unreachable; any other error only means the status could not be read.
 */
export function schedulerHealth(health: Health | undefined, error: unknown, now: Date): SchedulerHealth {
  if (!health) {
    if (!error) return { state: 'pending', tone: 'neutral', label: 'Проверяем…', short: 'Проверяем…', detail: '' }
    return isApiError(error) && error.isNetwork
      ? { state: 'unreachable', tone: 'danger', label: 'Нет связи с сервером', short: 'Нет связи', detail: 'Статус планировщика неизвестен' }
      : { state: 'unreachable', tone: 'warning', label: 'Статус недоступен', short: 'Статус недоступен', detail: 'Сервер не отдал статус планировщика' }
  }
  if (health.status === 'error' || !health.db_ok) {
    return { state: 'down', tone: 'danger', label: 'База данных недоступна', short: 'База недоступна', detail: 'Сбор и дашборд не могут записывать данные' }
  }
  const beat = heartbeatText(health.scheduler_heartbeat_at, now)
  if (health.scheduler_alive) {
    return { state: 'ok', tone: 'success', label: 'Планировщик работает', short: 'Работает', detail: beat ? `пульс ${beat}` : 'пульс есть' }
  }
  if (!health.scheduler_heartbeat_at) {
    return { state: 'stopped', tone: 'warning', label: 'Планировщик не запущен', short: 'Не запущен', detail: 'Пульса ещё не было' }
  }
  return { state: 'stale', tone: 'warning', label: 'Планировщик не отвечает', short: 'Не отвечает', detail: `последний пульс ${beat}` }
}

// ---------------------------------------------------------------------------------------------
// Run log
// ---------------------------------------------------------------------------------------------

export interface RunDay {
  /** Oslo date key, e.g. "2026-09-17". */
  key: string
  /** A timestamp of that day (for formatDayHeading). */
  date: string
  runs: Run[]
}

/** Groups runs (newest first from the API) by Oslo calendar day, keeping the order. */
export function groupRunsByDay(runs: readonly Run[]): RunDay[] {
  const days: RunDay[] = []
  for (const run of runs) {
    const key = osloDateKey(run.started_at)
    const current = days.at(-1)
    if (current && current.key === key) current.runs.push(run)
    else days.push({ key, date: run.started_at, runs: [run] })
  }
  return days
}

export function runIssueCount(run: Pick<Run, 'warnings' | 'error_text'>): number {
  return (run.warnings?.length ?? 0) + (run.error_text ? 1 : 0)
}

/** Hours between the oldest and newest run start (0 for fewer than two runs). */
export function runsSpanHours(runs: readonly Pick<Run, 'started_at'>[]): number {
  const times = runs.map((r) => Date.parse(r.started_at)).filter(Number.isFinite)
  if (times.length < 2) return 0
  return (Math.max(...times) - Math.min(...times)) / 3_600_000
}

/** Run of each source's `last_run` found in a recent-runs page (for requests/bytes of the last run). */
export function lastRunsFromPage(sources: readonly Source[], runs: readonly Run[] | undefined): Map<string, Run> {
  const byId = new Map((runs ?? []).map((r) => [r.id, r]))
  const out = new Map<string, Run>()
  for (const s of sources) {
    const run = s.last_run ? byId.get(s.last_run.id) : undefined
    if (run) out.set(s.key, run)
  }
  return out
}
