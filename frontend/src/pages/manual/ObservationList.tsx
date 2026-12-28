/**
 * Manual observations grouped by facility (spec §4.7). Each group is one card: facility link,
 * district and last check on top, then entries newest first with a method icon, the date, the
 * summary and whatever details were recorded (availability, prices, capacity, notes).
 */
import { Footprints, Globe, Mail, MessageSquareText, Phone, Plus, type LucideIcon } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

import type { ManualMethod, ManualObservation } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/cn'
import { formatCount, formatDate, formatM2, formatNok } from '@/lib/format'
import { districtLabel, MANUAL_METHOD_LABELS } from '@/lib/i18n'

import { daysAgoLabel, parseManualPrices, type FacilityObservationGroup } from './manual-model'
import { MetaLine } from './MetaLine'

export const METHOD_ICON: Record<ManualMethod, LucideIcon> = {
  call: Phone,
  email: Mail,
  visit: Footprints,
  web: Globe,
  other: MessageSquareText,
}

export function MethodIcon({ method, className }: { method: ManualMethod; className?: string }) {
  const Icon = METHOD_ICON[method] ?? MessageSquareText
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-8 shrink-0 place-items-center rounded-lg border border-line-strong bg-surface-2 text-fg-2 [&_svg]:size-4',
        className,
      )}
    >
      <Icon />
    </span>
  )
}

export interface ObservationListProps {
  groups: readonly FacilityObservationGroup[]
  districtNames?: ReadonlyMap<string, string>
  todayKey: string
  /** Id of the observation saved in this session (gets a "Добавлено" mark). */
  recentId?: number | null
  onAdd: (facilityKey: string) => void
  stale?: boolean
}

export function ObservationList({ groups, districtNames, todayKey, recentId, onAdd, stale }: ObservationListProps) {
  return (
    <div className={cn('space-y-4 transition-opacity duration-200', stale && 'opacity-60')} aria-busy={stale || undefined}>
      {groups.map((group) => (
        <FacilityGroup
          key={group.facilityKey}
          group={group}
          districtName={group.districtKey ? (districtNames?.get(group.districtKey) ?? districtLabel(group.districtKey)) : null}
          todayKey={todayKey}
          recentId={recentId}
          onAdd={onAdd}
        />
      ))}
    </div>
  )
}

function FacilityGroup({
  group,
  districtName,
  todayKey,
  recentId,
  onAdd,
}: {
  group: FacilityObservationGroup
  districtName: string | null
  todayKey: string
  recentId?: number | null
  onAdd: (facilityKey: string) => void
}) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className="overflow-hidden rounded-xl border border-line bg-surface">
      <header className="flex items-start justify-between gap-3 px-4 pb-3 pt-4 sm:px-5">
        <div className="min-w-0 space-y-0.5">
          <h3 id={headingId} className="text-[15px] font-semibold leading-6 tracking-[-0.01em] text-fg">
            <Link
              to={`/facilities/${encodeURIComponent(group.facilityKey)}`}
              className="focus-ring rounded-sm hover:underline hover:decoration-fg-3 hover:underline-offset-[3px]"
            >
              {group.facilityName}
            </Link>
          </h3>
          <MetaLine
            className="num"
            parts={[
              districtName,
              formatCount(group.items.length, ['наблюдение', 'наблюдения', 'наблюдений']),
              `последнее ${daysAgoLabel(group.latestOn, todayKey)}`,
            ]}
          />
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="-mr-2 shrink-0"
          onClick={() => onAdd(group.facilityKey)}
          aria-label={`Добавить наблюдение: ${group.facilityName}`}
        >
          <Plus aria-hidden />
          <span className="hidden sm:inline">Добавить</span>
        </Button>
      </header>
      <ol className="border-t border-line">
        {group.items.map((item, i) => (
          <li key={item.id} className={cn(i > 0 && 'border-t border-line')}>
            <ObservationEntry observation={item} todayKey={todayKey} isRecent={item.id === recentId} />
          </li>
        ))}
      </ol>
    </section>
  )
}

const NOTES_CLAMP = 280

export function ObservationEntry({
  observation: o,
  todayKey,
  isRecent,
}: {
  observation: ManualObservation
  todayKey: string
  isRecent?: boolean
}) {
  const prices = parseManualPrices(o.prices)
  const capacity = [
    o.capacity_units != null ? formatCount(o.capacity_units, ['бокс', 'бокса', 'боксов']) : null,
    o.capacity_m2 != null ? formatM2(o.capacity_m2) : null,
  ].filter(Boolean)
  const hasDetails = Boolean(o.availability_text?.trim() || prices.length || capacity.length || o.notes?.trim())

  return (
    <article
      className={cn(
        'grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 px-4 py-3.5 sm:px-5',
        isRecent && 'animate-fade-in bg-accent-soft',
      )}
    >
      <MethodIcon method={o.method} className="mt-0.5" />
      <div className="min-w-0 space-y-1.5">
        <p className="num flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] leading-5 text-fg-3">
          <span className="font-medium text-fg-2">{MANUAL_METHOD_LABELS[o.method] ?? o.method}</span>
          <span aria-hidden>·</span>
          <time dateTime={o.observed_on}>{formatDate(o.observed_on)}</time>
          <span className="text-fg-3">({daysAgoLabel(o.observed_on, todayKey)})</span>
          {isRecent && (
            <Badge variant="accent" size="sm">
              Добавлено
            </Badge>
          )}
        </p>
        <p className="break-words text-sm leading-6 text-fg">{o.summary}</p>
        {hasDetails && (
          <dl className="grid gap-x-4 gap-y-1.5 pt-0.5 text-[13px] leading-5 sm:grid-cols-[6.5rem_minmax(0,1fr)]">
            {o.availability_text?.trim() && (
              <Detail term="Наличие">
                <span className="whitespace-pre-line">{o.availability_text.trim()}</span>
              </Detail>
            )}
            {prices.length > 0 && (
              <Detail term="Цены">
                <ul className="flex flex-wrap gap-1.5">
                  {prices.map((p, i) => (
                    <li key={i} className="num rounded-md border border-line bg-inset px-2 py-0.5 text-fg-2">
                      {p.size_m2 != null && <span className="text-fg-3">{formatM2(p.size_m2)} · </span>}
                      {p.price_nok != null ? <span className="font-medium text-fg">{formatNok(p.price_nok)}</span> : null}
                      {p.note && (
                        <span className="text-fg-3">
                          {p.price_nok != null ? ', ' : ''}
                          {p.note}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </Detail>
            )}
            {capacity.length > 0 && <Detail term="Вместимость">{capacity.join(' · ')}</Detail>}
            {o.notes?.trim() && (
              <Detail term="Заметки">
                <Notes text={o.notes.trim()} />
              </Detail>
            )}
          </dl>
        )}
      </div>
    </article>
  )
}

function Detail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-fg-3">{term}</dt>
      <dd className="mb-1 min-w-0 break-words text-fg-2 sm:mb-0">{children}</dd>
    </div>
  )
}

function Notes({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  if (text.length <= NOTES_CLAMP) return <span className="whitespace-pre-line">{text}</span>
  return (
    <>
      <span id={id} className={cn('whitespace-pre-line', !open && 'line-clamp-3')}>
        {text}
      </span>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="focus-ring mt-1 block rounded-sm text-accent underline-offset-4 hover:underline"
      >
        {open ? 'Свернуть' : 'Показать полностью'}
      </button>
    </>
  )
}

export function ObservationListSkeleton() {
  return (
    <div role="status" aria-label="Загрузка наблюдений" className="space-y-4">
      {[2, 1].map((rows, g) => (
        <div key={g} aria-hidden className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="space-y-2 px-4 pb-3 pt-4 sm:px-5">
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-3 w-40" />
          </div>
          {Array.from({ length: rows }, (_, r) => (
            <div key={r} className="flex gap-3 border-t border-line px-4 py-3.5 sm:px-5">
              <Skeleton className="size-8 shrink-0 rounded-lg" />
              <div className="min-w-0 flex-1 space-y-2 pt-1">
                <Skeleton className="h-3 w-32" />
                <Skeleton className="h-3.5 w-4/5" />
                <Skeleton className="h-3 w-3/5" />
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
