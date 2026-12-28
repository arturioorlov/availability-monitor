/**
 * Manual (mystery-shopper) observations of one facility with an "add" action.
 */
import { ClipboardPen, Globe, Mail, MapPin, MessageSquare, Phone, Plus, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'

import { useManualObservations } from '@/api/hooks'
import type { ManualMethod, ManualObservation } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { QueryState } from '@/components/ui/query-state'
import { SkeletonText } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/states'
import { cn } from '@/lib/cn'
import { formatCount, formatDateLong, formatM2 } from '@/lib/format'
import { MANUAL_METHOD_LABELS } from '@/lib/i18n'

import { PanelHeader } from './parts'
import { formatManualPrice, parseManualPrices } from './timeline'

const LIMIT = 10

const METHOD_ICON: Record<ManualMethod, LucideIcon> = {
  call: Phone,
  email: Mail,
  visit: MapPin,
  web: Globe,
  other: MessageSquare,
}

export interface ManualObservationsPanelProps {
  facilityKey: string
  onAdd: () => void
  /** Hide the panel's own add button (when the page header already offers it nearby). */
  hideAddButton?: boolean
  className?: string
}

/** Shared params so FacilityAbout reuses the same cached query. */
export const manualParams = (facilityKey: string) => ({ facility: [facilityKey], limit: LIMIT })

export function ManualObservationsPanel({ facilityKey, onAdd, hideAddButton, className }: ManualObservationsPanelProps) {
  const observations = useManualObservations(manualParams(facilityKey))

  return (
    <section className={cn('flex min-w-0 flex-col rounded-xl border border-line bg-surface', className)} aria-labelledby="manual-title">
      <PanelHeader
        id="manual-title"
        title="Ручные наблюдения"
        description="Звонки, письма и визиты"
        actions={
          hideAddButton ? undefined : (
            <Button variant="secondary" size="sm" onClick={onAdd}>
              <Plus aria-hidden />
              Добавить
            </Button>
          )
        }
      />
      <div className="px-4 pb-4 pt-2 sm:px-5 sm:pb-5">
        <QueryState
          query={observations}
          compact
          errorTitle="Не удалось загрузить наблюдения"
          skeleton={<SkeletonText lines={6} className="py-2" />}
          isEmpty={(page) => page.items.length === 0}
          empty={
            <EmptyState
              compact
              icon={ClipboardPen}
              title="Наблюдений пока нет"
              description="Позвоните или напишите оператору и запишите, что узнали: свободные боксы, цены, вместимость."
              action={
                hideAddButton ? (
                  <Button variant="secondary" size="sm" onClick={onAdd}>
                    <Plus aria-hidden />
                    Добавить наблюдение
                  </Button>
                ) : undefined
              }
            />
          }
        >
          {(page, { stale }) => (
            <div className={cn('transition-opacity', stale && 'opacity-60')}>
              <ol className="divide-y divide-line">
                {page.items.map((o) => (
                  <ManualItem key={o.id} observation={o} />
                ))}
              </ol>
              {page.total > page.items.length && (
                <Button asChild variant="link" size="sm" className="mt-3">
                  <Link to={`/manual?facility=${encodeURIComponent(facilityKey)}`}>
                    Все наблюдения ({page.total})
                  </Link>
                </Button>
              )}
            </div>
          )}
        </QueryState>
      </div>
    </section>
  )
}

function ManualItem({ observation: o }: { observation: ManualObservation }) {
  const prices = parseManualPrices(o.prices)
  const Icon = METHOD_ICON[o.method] ?? MessageSquare
  const capacity = [
    o.capacity_units != null ? formatCount(o.capacity_units, ['бокс', 'бокса', 'боксов']) : null,
    o.capacity_m2 != null ? formatM2(o.capacity_m2, 0) : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <li className="space-y-1.5 py-3 first:pt-1 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <time dateTime={o.observed_on} className="num text-[13px] font-medium text-fg">
          {formatDateLong(o.observed_on)}
        </time>
        <Badge variant="outline" size="sm" icon={<Icon aria-hidden />}>
          {MANUAL_METHOD_LABELS[o.method] ?? o.method}
        </Badge>
      </div>
      <p className="text-[13px] leading-5 text-fg [overflow-wrap:anywhere]">{o.summary}</p>
      {o.availability_text && (
        <p className="text-[13px] leading-5 text-fg-2 [overflow-wrap:anywhere]">
          <span className="text-fg-3">Доступность: </span>
          {o.availability_text}
        </p>
      )}
      {prices.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Цены">
          {prices.map((p, i) => (
            <li key={i} className="num rounded-md border border-line bg-inset px-1.5 py-0.5 text-xs text-fg-2">
              {formatManualPrice(p)}
            </li>
          ))}
        </ul>
      )}
      {capacity && (
        <p className="num text-[13px] text-fg-2">
          <span className="text-fg-3">Вместимость: </span>
          {capacity}
        </p>
      )}
      {o.notes && <p className="whitespace-pre-line text-xs leading-5 text-fg-3 [overflow-wrap:anywhere]">{o.notes}</p>}
    </li>
  )
}
