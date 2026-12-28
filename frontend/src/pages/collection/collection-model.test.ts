import { describe, expect, it } from 'vitest'

import { ApiError } from '@/api/client'
import type { Health, Run, Source } from '@/api/types'

import {
  applyRunRequested,
  commonQuietHours,
  dueReasonLabel,
  groupRunsByDay,
  heartbeatText,
  intervalInfo,
  lastRunsFromPage,
  runButtonState,
  runIssueCount,
  runsSpanHours,
  schedulerHealth,
  sourceStatus,
  summarizeSources,
} from './collection-model'

const NBSP = String.fromCharCode(160)

function source(key: string, patch: Partial<Source> = {}): Source {
  return {
    key,
    adapter: 'operator_b',
    enabled: true,
    base_interval_min: 180,
    peak_interval_min: 60,
    current_interval_min: 180,
    quiet_start_hour: 23,
    quiet_end_hour: 6,
    params: {},
    notes: null,
    facility_keys: [`${key}-a`],
    last_run: { id: 1, trigger: 'schedule', status: 'ok', started_at: '2026-09-17T14:28:07+02:00', finished_at: '2026-09-17T14:28:23+02:00' },
    last_ok_at: '2026-09-17T14:28:07+02:00',
    consecutive_failures: 0,
    next_due_at: '2026-09-17T17:28:07+02:00',
    due_now: false,
    due_reason: 'not due',
    run_requested: false,
    ...patch,
  }
}

function run(id: number, startedAt: string, patch: Partial<Run> = {}): Run {
  return {
    id,
    source_key: 'operators_1',
    trigger: 'schedule',
    status: 'ok',
    started_at: startedAt,
    finished_at: startedAt,
    duration_s: 2.4,
    requests_count: 3,
    bytes_total: 20480,
    listings_count: 20,
    error_text: null,
    warnings: null,
    ...patch,
  }
}

describe('source status and run button', () => {
  it('describes disabled, never-run, running and finished sources', () => {
    expect(sourceStatus(source('a', { enabled: false }))).toEqual({ tone: 'neutral', label: 'Отключён' })
    expect(sourceStatus(source('a', { last_run: null }))).toEqual({ tone: 'neutral', label: 'Не запускался' })
    expect(sourceStatus(source('a'))).toEqual({ tone: 'success', label: 'Успешно' })
    const running = source('a', { last_run: { ...source('a').last_run!, status: 'running', finished_at: null } })
    expect(sourceStatus(running)).toEqual({ tone: 'info', label: 'Выполняется' })
    expect(sourceStatus(source('a', { last_run: { ...source('a').last_run!, status: 'blocked' } })).tone).toBe('danger')
  })

  it('picks the button state with running before requested', () => {
    expect(runButtonState(source('a'))).toBe('ready')
    expect(runButtonState(source('a', { run_requested: true }))).toBe('requested')
    expect(runButtonState(source('a', { enabled: false, run_requested: true }))).toBe('disabled')
    const running = source('a', { run_requested: true, last_run: { ...source('a').last_run!, status: 'running' } })
    expect(runButtonState(running)).toBe('running')
  })

  it('updates run_requested optimistically without touching other sources', () => {
    const list = [source('a'), source('b')]
    const next = applyRunRequested(list, 'b', true)!
    expect(next).not.toBe(list)
    expect(next[0]).toBe(list[0])
    expect(next[1].run_requested).toBe(true)
    // no-op keeps the reference (no needless re-render); rollback flips it back
    expect(applyRunRequested(next, 'b', true)).toBe(next)
    expect(applyRunRequested(next, 'b', false)![1].run_requested).toBe(false)
    expect(applyRunRequested(undefined, 'b', true)).toBeUndefined()
    expect(applyRunRequested(list, 'missing', true)).toBe(list)
  })

  it('translates due reasons', () => {
    expect(dueReasonLabel(source('a'))).toBe('По расписанию')
    expect(dueReasonLabel(source('a', { due_reason: 'quiet hours' }))).toBe('Тихие часы')
    expect(dueReasonLabel(source('a', { due_reason: 'retry after failure' }))).toBe('Повтор после ошибки')
    expect(dueReasonLabel(source('a', { due_reason: 'something new' }))).toBe('something new')
    expect(dueReasonLabel(source('a', { run_requested: true }))).toBe('Запрошен вручную')
    expect(dueReasonLabel(source('a', { enabled: false, due_reason: null }))).toBe('Не запускается')
  })

  it('reads normal/peak intervals and quiet hours', () => {
    expect(intervalInfo(source('a'))).toEqual({
      current: 180,
      base: 180,
      peak: 60,
      hasPeak: true,
      peakActive: false,
      quietHours: '23–06',
    })
    expect(intervalInfo(source('a', { current_interval_min: 60 })).peakActive).toBe(true)
    const weekly = intervalInfo(source('a', { base_interval_min: 10080, peak_interval_min: 10080, current_interval_min: 10080, quiet_start_hour: null }))
    expect(weekly).toMatchObject({ hasPeak: false, peakActive: false, quietHours: null })
  })
})

describe('commonQuietHours', () => {
  it('returns the shared quiet hours of enabled sources only', () => {
    expect(commonQuietHours([source('a'), source('b'), source('c', { enabled: false, quiet_start_hour: 1 })])).toBe('23–06')
    expect(commonQuietHours([source('a'), source('b', { quiet_end_hour: 7 })])).toBeNull()
    expect(commonQuietHours([source('a', { quiet_start_hour: null })])).toBeNull()
    expect(commonQuietHours([])).toBeNull()
  })
})

describe('summarizeSources', () => {
  it('counts healthy, failing and warning sources and finds the next and last run', () => {
    const list = [
      source('operators_2', { next_due_at: '2026-09-17T17:28:07+02:00' }),
      source('operators_1', {
        consecutive_failures: 3,
        last_run: { id: 9, trigger: 'schedule', status: 'failed', started_at: '2026-09-17T16:00:00+02:00', finished_at: null },
        next_due_at: '2026-09-17T16:30:00+02:00',
      }),
      source('operators_4', {
        current_interval_min: 120,
        base_interval_min: 240,
        peak_interval_min: 120,
        last_run: { id: 8, trigger: 'manual', status: 'partial', started_at: '2026-09-17T15:00:00+02:00', finished_at: null },
        run_requested: true,
      }),
      source('old', { enabled: false, next_due_at: '2026-09-17T15:00:00+02:00' }),
    ]
    const s = summarizeSources(list)
    expect(s.total).toBe(4)
    expect(s.enabled).toBe(3)
    expect(s.disabled).toBe(1)
    expect(s.failing.map((x) => x.key)).toEqual(['operators_1'])
    expect(s.warning.map((x) => x.key)).toEqual(['operators_4'])
    expect(s.healthy).toBe(1)
    expect(s.requested.map((x) => x.key)).toEqual(['operators_4'])
    // disabled sources never count as "next"
    expect(s.next?.source.key).toBe('operators_1')
    expect(s.last?.source.key).toBe('operators_1')
    expect(s.peakActive).toBe(true)
  })
})

describe('scheduler health', () => {
  const now = new Date('2026-09-17T16:00:30+02:00')
  const health = (patch: Partial<Health> = {}): Health => ({
    status: 'ok',
    db_ok: true,
    checked_at: '2026-09-17T16:00:30+02:00',
    scheduler_alive: true,
    scheduler_heartbeat_at: '2026-09-17T16:00:18+02:00',
    scheduler_heartbeat_age_s: 12,
    scheduler_progress_at: null,
    sources: [],
    ...patch,
  })

  it('formats heartbeat age in seconds, then relative time', () => {
    expect(heartbeatText('2026-09-17T16:00:28+02:00', now)).toBe('только что')
    expect(heartbeatText('2026-09-17T16:00:18+02:00', now)).toBe(`12${NBSP}с назад`)
    expect(heartbeatText('2026-09-17T15:40:00+02:00', now)).toBe(`20${NBSP}мин назад`)
    expect(heartbeatText(null, now)).toBeNull()
  })

  it('maps health to a state, tone and Russian label', () => {
    expect(schedulerHealth(health(), null, now)).toEqual({
      state: 'ok',
      tone: 'success',
      label: 'Планировщик работает',
      short: 'Работает',
      detail: `пульс 12${NBSP}с назад`,
    })
    expect(schedulerHealth(health({ status: 'degraded', scheduler_alive: false, scheduler_heartbeat_at: '2026-09-17T15:00:00+02:00' }), null, now)).toMatchObject({
      state: 'stale',
      tone: 'warning',
      detail: `последний пульс 1${NBSP}ч назад`,
    })
    expect(schedulerHealth(health({ status: 'degraded', scheduler_alive: false, scheduler_heartbeat_at: null }), null, now).state).toBe('stopped')
    expect(schedulerHealth(health({ status: 'error', db_ok: false }), null, now).state).toBe('down')
    const network = new ApiError(0, '/api/health', 'offline')
    expect(schedulerHealth(undefined, network, now)).toMatchObject({ state: 'unreachable', tone: 'danger', short: 'Нет связи' })
    const server = new ApiError(500, '/api/health', 'boom')
    expect(schedulerHealth(undefined, server, now)).toMatchObject({ state: 'unreachable', tone: 'warning', short: 'Статус недоступен' })
    expect(schedulerHealth(undefined, null, now).state).toBe('pending')
  })
})

describe('run log helpers', () => {
  it('groups runs by Oslo day keeping API order', () => {
    const runs = [
      run(4, '2026-09-18T00:30:00+02:00'),
      run(3, '2026-09-17T23:50:00+02:00'),
      // 21:59 UTC is 23:59 in Oslo: still the 17th there
      run(2, '2026-09-17T21:59:00Z'),
      run(1, '2026-09-16T10:00:00+02:00'),
    ]
    const days = groupRunsByDay(runs)
    expect(days.map((d) => [d.key, d.runs.map((r) => r.id)])).toEqual([
      ['2026-09-18', [4]],
      ['2026-09-17', [3, 2]],
      ['2026-09-16', [1]],
    ])
    expect(groupRunsByDay([])).toEqual([])
  })

  it('counts issues and the time span', () => {
    expect(runIssueCount(run(1, '2026-09-17T10:00:00+02:00'))).toBe(0)
    expect(runIssueCount(run(1, '2026-09-17T10:00:00+02:00', { warnings: ['a', 'b'], error_text: 'boom' }))).toBe(3)
    expect(runsSpanHours([run(1, '2026-09-17T10:00:00+02:00')])).toBe(0)
    expect(runsSpanHours([run(2, '2026-09-17T16:30:00+02:00'), run(1, '2026-09-17T10:00:00+02:00')])).toBe(6.5)
  })

  it('finds the last run of each source in a recent page', () => {
    const sources = [source('operators_1', { last_run: { ...source('x').last_run!, id: 7 } }), source('operators_8', { last_run: { ...source('x').last_run!, id: 2 } }), source('new', { last_run: null })]
    const map = lastRunsFromPage(sources, [run(8, '2026-09-17T16:00:00+02:00'), run(7, '2026-09-17T15:00:00+02:00')])
    expect([...map.keys()]).toEqual(['operators_1'])
    expect(map.get('operators_1')?.id).toBe(7)
    expect(lastRunsFromPage(sources, undefined).size).toBe(0)
  })
})
