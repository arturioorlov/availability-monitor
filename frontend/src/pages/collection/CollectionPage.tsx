/**
 * /collection «Сбор данных» — spec §4.6: scheduler heartbeat summary, sources table (status dot,
 * last/next run, normal/peak interval, consecutive failures, requests, «Запустить сейчас» with an
 * optimistic "requested" state and a toast) and the recent runs log with expandable warnings.
 * Sources, runs and health refresh every minute (src/api/hooks.ts).
 */
import { Play, RadioTower } from 'lucide-react'
import { useMemo } from 'react'

import { useHealth, useRuns, useSources } from '@/api/hooks'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Section } from '@/components/ui/layout'
import { QueryState } from '@/components/ui/query-state'
import { TableSkeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/states'

import { commonQuietHours, DUE_REASON_LABELS, runButtonState, summarizeSources } from './collection-model'
import { RUNS_PAGE, RunsLog } from './RunsLog'
import { SchedulerSummary } from './SchedulerSummary'
import { SourcesTable } from './SourcesTable'
import { useLastRuns, useRunNow } from './use-collection'

export default function CollectionPage() {
  const health = useHealth()
  const sources = useSources()
  // Same query key as the log's default page, so the table and the log share one request.
  const recentRuns = useRuns({ limit: RUNS_PAGE })
  const lastRuns = useLastRuns(sources.data, recentRuns.data?.items)
  const runNow = useRunNow({ schedulerAlive: health.data?.scheduler_alive ?? true })

  const summary = useMemo(() => (sources.data ? summarizeSources(sources.data) : null), [sources.data])
  const ready = useMemo(() => (sources.data ?? []).filter((s) => runButtonState(s) === 'ready'), [sources.data])
  const sourceKeys = useMemo(() => sources.data?.map((s) => s.key), [sources.data])
  const quiet = useMemo(() => (sources.data ? commonQuietHours(sources.data) : null), [sources.data])
  const schedulerStalled = health.data != null && !health.data.scheduler_alive

  return (
    <div className="space-y-8">
      <SchedulerSummary health={health} sources={sources.data} sourcesPending={sources.isPending} />

      <Section
        title="Источники"
        description={`У каждого источника своё расписание${quiet ? `, с ${quiet.replace('–', ' до ')} сбор не идёт (тихие часы)` : ''}. «Запустить сейчас» ставит внеочередной запуск — планировщик выполнит его на ближайшем такте.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {summary?.peakActive && (
              <Badge variant="accent" title="С 28-го по 3-е число интервалы короче: в это время чаще освобождаются и сдаются боксы">
                Пиковый режим: 28-е – 3-е число
              </Badge>
            )}
            {/* One primary action for the whole table instead of ten identical row buttons. */}
            <Button
              size="sm"
              variant="primary"
              disabled={ready.length === 0}
              onClick={() => ready.forEach((s) => runNow(s))}
              aria-label={`Запустить все источники (${ready.length})`}
            >
              <Play aria-hidden />
              Запустить все
            </Button>
          </div>
        }
      >
        <QueryState
          query={sources}
          skeleton={
            <div className="rounded-xl border border-line bg-surface" role="status" aria-label="Загрузка источников">
              <TableSkeleton rows={6} columns={7} />
            </div>
          }
          isEmpty={(d) => d.length === 0}
          empty={
            <div className="rounded-xl border border-line bg-surface">
              <EmptyState
                icon={RadioTower}
                title="Источники не настроены"
                description="В реестре пока нет ни одного источника данных. Их добавляют на сервере командой инициализации реестра."
              />
            </div>
          }
        >
          {(data, { stale }) => (
            <SourcesTable
              sources={data}
              lastRuns={lastRuns}
              onRunNow={runNow}
              commonQuietHours={quiet}
              // Stated once in the amber callout at the top of the page while the scheduler is down.
              suppressedReason={schedulerStalled ? DUE_REASON_LABELS['interval elapsed'] : null}
              stale={stale}
            />
          )}
        </QueryState>
      </Section>

      <Section
        title="Журнал запусков"
        description="Последние запуски всех источников, новые сверху. Строки с предупреждениями сборщика раскрываются."
      >
        <RunsLog sourceKeys={sourceKeys} />
      </Section>
    </div>
  )
}
