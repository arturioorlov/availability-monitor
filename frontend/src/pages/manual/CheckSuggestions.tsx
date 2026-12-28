/**
 * "Где нужна ручная проверка": facilities whose websites do not show availability, with the date
 * of the last manual check and a one-click way to record a new one for that facility.
 */
import { PhoneCall, Plus } from 'lucide-react'
import { Link } from 'react-router-dom'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/states'
import { cn } from '@/lib/cn'
import { formatDate } from '@/lib/format'

import { CHECK_REASON_LABELS, daysAgoLabel, type CheckCandidate } from './manual-model'
import { MetaLine } from './MetaLine'

export interface CheckSuggestionsProps {
  candidates: readonly CheckCandidate[]
  todayKey: string
  onAdd: (facilityKey: string) => void
  /** The observation history failed to load: do not claim "never checked". */
  historyUnavailable?: boolean
}

export function CheckSuggestions({ candidates, todayKey, onAdd, historyUnavailable = false }: CheckSuggestionsProps) {
  if (candidates.length === 0) {
    return (
      <div className="rounded-xl border border-line bg-surface">
        <EmptyState
          compact
          icon={PhoneCall}
          title="Все площадки показывают наличие онлайн"
          description="Ручные наблюдения всё равно можно добавлять — например, после визита."
        />
      </div>
    )
  }

  return (
    <ul className="overflow-hidden rounded-xl border border-line bg-surface">
      {candidates.map((c, i) => (
        <li
          key={c.key}
          className={cn(
            'flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:flex-nowrap sm:px-5',
            i > 0 && 'border-t border-line',
          )}
        >
          <div className="min-w-0 flex-1 basis-full sm:basis-auto">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Link
                to={`/facilities/${encodeURIComponent(c.key)}`}
                className="focus-ring rounded-sm text-sm font-medium text-fg hover:underline hover:decoration-fg-3 hover:underline-offset-[3px]"
              >
                {c.name}
              </Link>
              {c.due && !historyUnavailable && (
                <Badge size="sm" variant="accent">
                  {c.lastObservedOn ? 'Пора обновить' : 'Не проверяли'}
                </Badge>
              )}
            </p>
            <MetaLine className="mt-0.5" parts={[c.districtName, CHECK_REASON_LABELS[c.reason]]} />
          </div>
          <p className="num text-[13px] text-fg-3 sm:w-40 sm:text-right">
            {historyUnavailable ? (
              'Дата проверки неизвестна'
            ) : c.lastObservedOn ? (
              <>
                Проверено <time dateTime={c.lastObservedOn}>{formatDate(c.lastObservedOn)}</time>
                <span className="block text-xs">{daysAgoLabel(c.lastObservedOn, todayKey)}</span>
              </>
            ) : (
              'Ручных наблюдений нет'
            )}
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onAdd(c.key)}
            aria-label={`Записать наблюдение: ${c.name}`}
            className="ml-auto sm:ml-0"
          >
            <Plus aria-hidden />
            Записать
          </Button>
        </li>
      ))}
    </ul>
  )
}

export function CheckSuggestionsSkeleton() {
  return (
    <div role="status" aria-label="Загрузка площадок" className="overflow-hidden rounded-xl border border-line bg-surface">
      {[0, 1, 2].map((i) => (
        <div key={i} aria-hidden className={cn('flex items-center gap-4 px-4 py-3.5 sm:px-5', i > 0 && 'border-t border-line')}>
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-3.5 w-52 max-w-full" />
            <Skeleton className="h-3 w-36" />
          </div>
          <Skeleton className="hidden h-3 w-28 sm:block" />
          <Skeleton className="h-8 w-24 rounded-lg" />
        </div>
      ))}
    </div>
  )
}
