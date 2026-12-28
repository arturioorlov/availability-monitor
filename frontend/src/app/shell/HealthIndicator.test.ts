import { describe, expect, it } from 'vitest'
import type { Health } from '@/api/types'
import { summarizeHealth } from './HealthIndicator'

const now = new Date('2026-09-18T12:00:00Z')
const healthy: Health = {
  status: 'ok', db_ok: true, checked_at: now.toISOString(), scheduler_alive: true,
  scheduler_heartbeat_at: now.toISOString(), scheduler_heartbeat_age_s: 0,
  scheduler_progress_at: now.toISOString(), sources: [],
}

describe('health freshness', () => {
  it('does not show cached success after a failed refresh', () => {
    expect(summarizeHealth(healthy, true, now).tone).toBe('bad')
  })
  it('does not show success when background refresh stopped', () => {
    expect(summarizeHealth(healthy, false, new Date(now.getTime() + 6 * 60_000)).tone).toBe('warn')
  })
  it('rejects an invalid check timestamp', () => {
    expect(summarizeHealth({ ...healthy, checked_at: 'invalid' }, false, now).tone).toBe('warn')
  })
  it.each(['partial', 'anomaly'] as const)('reports %s collection as a warning', (status) => {
    const h = { ...healthy, sources: [{ key: 'operators_1', enabled: true, last_run_status: status, last_run_at: now.toISOString() }] }
    expect(summarizeHealth(h, false, now).tone).toBe('warn')
  })
  it('keeps fresh successful health green', () => {
    expect(summarizeHealth(healthy, false, now).tone).toBe('ok')
  })
})
