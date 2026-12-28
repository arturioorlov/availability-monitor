/**
 * Facility page header: back link, operator · district, address and operator website, state,
 * collection status, last update / next run, and the "add manual observation" action.
 * The facility name itself is the shell h1 (usePageTitle).
 */
import { ExternalLink, Hand, Plus, RadioTower } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import type { Facility, FacilityState, Source } from '@/api/types'
import { Badge, SIGNAL_BADGE_VARIANT, type BadgeVariant } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/layout'
import { RelativeTime } from '@/components/ui/relative-time'
import { Skeleton } from '@/components/ui/skeleton'
import { StatusBadge } from '@/components/ui/status-badge'
import { formatCount, toDate } from '@/lib/format'
import { runStatusLabel, runStatusTone } from '@/lib/i18n'
import { SignalDot } from '@/pages/collection/signal'

export interface FacilityHeaderProps {
  facility: Facility
  state: FacilityState
  districtName: string
  source: Source | undefined
  sourcesLoading: boolean
  nowMs: number
  onAddObservation: () => void
}

export function FacilityHeader({ facility, state, districtName, source, sourcesLoading, nowMs, onAddObservation }: FacilityHeaderProps) {
  const website = safeHttpUrl(facility.operator.website)
  const snap = facility.latest_snapshot

  return (
    <PageHeader
      back={{ to: '/facilities', label: 'Все площадки' }}
      // The shell h1 truncates («operators_2 Example City Sent…») and the full name appeared nowhere
      // else on the page. Below sm the body carries it in full; above sm the shell header fits it.
      title={facility.name}
      titleClassName="line-clamp-2 text-balance text-[17px] leading-tight sm:hidden"
      eyebrow={
        <span className="inline-flex flex-wrap items-center gap-x-1.5">
          <span className="text-fg-2">{facility.operator.name}</span>
          <span aria-hidden>·</span>
          <Link
            to={`/facilities?district=${encodeURIComponent(facility.district_key)}`}
            className="focus-ring rounded-sm underline-offset-4 hover:text-fg hover:underline"
          >
            {districtName}
          </Link>
        </span>
      }
      description={
        facility.address || website ? (
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {facility.address && <span>{facility.address}</span>}
            {facility.address && website && (
              <span aria-hidden className="text-fg-3">
                ·
              </span>
            )}
            {website && (
              <a
                href={website.href}
                target="_blank"
                rel="noopener noreferrer"
                title={website.href}
                className="focus-ring inline-flex items-center gap-1 rounded-sm text-accent underline-offset-4 hover:underline"
              >
                {website.host}
                <ExternalLink className="size-3.5" aria-hidden />
                <span className="sr-only">(сайт оператора, откроется в новой вкладке)</span>
              </a>
            )}
          </span>
        ) : undefined
      }
      meta={
        <>
          {/* Only the MARKET state carries colour here. A green «Сбор: успешно» next to a green
              «Есть свободные» made pipeline health compete with the answer the page exists to give —
              and won, being second. Pipeline health is a neutral chip with a status dot; it turns
              red only for a real run of failures, which is an exception worth the colour. */}
          <StatusBadge facilityState={state} />
          <CollectionBadge facility={facility} source={source} loading={sourcesLoading} />
          {!facility.active && <Badge variant="neutral">Не отслеживается</Badge>}
          {/* One sentence that resolves its own tense: the snapshot, the run that produced it and
              the next run are three different facts about three different moments. */}
          <span className="num text-[13px] text-fg-3">
            {snap ? <RelativeTime value={snap.observed_at} prefix="Снимок" /> : facility.source_key ? 'Снимков ещё не было' : null}
            {snap && source?.last_run?.status && (
              <> · последний сбор {runStatusLabel(source.last_run.status).toLowerCase()}</>
            )}
            {source?.enabled && source.next_due_at && <NextRun at={source.next_due_at} dueNow={source.due_now} nowMs={nowMs} />}
          </span>
        </>
      }
      // primary = accent fill everywhere (login «Войти», «Сохранить наблюдение», «Запустить все»)
      actions={
        <Button variant="primary" size="sm" onClick={onAddObservation}>
          <Plus aria-hidden />
          Добавить наблюдение
        </Button>
      }
    />
  )
}

function NextRun({ at, dueNow, nowMs }: { at: string; dueNow: boolean; nowMs: number }) {
  const due = toDate(at)
  if (dueNow || (due && due.getTime() <= nowMs)) return <> · сбор в очереди</>
  return (
    <>
      {' · '}
      <RelativeTime value={at} prefix="следующий сбор" />
    </>
  )
}

function CollectionBadge({ facility, source, loading }: { facility: Facility; source: Source | undefined; loading: boolean }) {
  if (!facility.source_key) {
    return (
      <Badge variant="neutral" icon={<Hand aria-hidden />}>
        Ручные наблюдения
      </Badge>
    )
  }
  if (loading) return <Skeleton className="h-6 w-32 rounded-full" />
  if (!source) return null

  const tone = runStatusTone(source.last_run?.status)
  let variant: BadgeVariant = 'neutral'
  let label = 'Сбор данных'
  let dot: ReactNode = <SignalDot tone={tone} />
  if (!source.enabled) {
    label = 'Сбор выключен'
    dot = <SignalDot tone="neutral" />
  } else if (source.consecutive_failures > 1) {
    // The one case where pipeline health earns colour of its own.
    variant = SIGNAL_BADGE_VARIANT.danger
    label = `Сбор: ${formatCount(source.consecutive_failures, ['ошибка', 'ошибки', 'ошибок'])} подряд`
    dot = null
  }
  return (
    <Link to="/collection" className="focus-ring rounded-full" title="Открыть «Сбор данных»">
      <Badge variant={variant} icon={dot ?? <RadioTower aria-hidden />}>
        {label}
      </Badge>
    </Link>
  )
}

/** Only http(s) links from the registry are rendered as links. */
export function safeHttpUrl(raw: string | null | undefined): { href: string; host: string } | null {
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    return { href: url.href, host: url.hostname.replace(/^www\./, '') }
  } catch {
    return null
  }
}
