import { render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import type { Overview, OverviewFacility, Page, StorageEvent } from '@/api/types'
import { TooltipProvider } from '@/components/ui/tooltip'

import { DistrictCard } from './DistrictCard'
import { MajorEventsFeed } from './MajorEventsFeed'
import { buildDistricts, trendFromValues } from './overview-model'

const NOW = new Date('2026-09-17T18:00:00+02:00')

function wrap(ui: ReactNode) {
  return render(
    <MemoryRouter>
      <TooltipProvider>{ui}</TooltipProvider>
    </MemoryRouter>,
  )
}

const facility = (p: Partial<OverviewFacility>): OverviewFacility => ({
  key: 'f',
  name: 'F',
  operator_key: 'op',
  operator_name: 'Operator',
  source_key: 'src',
  active: true,
  lat: 50.0,
  lon: 10.0,
  last_snapshot_at: '2026-09-17T16:00:00+02:00',
  listings_present: 10,
  listings_available: 0,
  units_available_sum: null,
  snapshot_anomaly: null,
  last_run_status: 'ok',
  last_run_at: null,
  events_7d: 0,
  ...p,
})

const overview: Overview = {
  generated_at: '2026-09-17T16:00:00+02:00',
  districts: [
    {
      key: 'districts_1',
      name_ru: 'districts_1',
      sort_order: 1,
      facilities: [
        facility({ key: 'facilities_1', name: 'facilities_1', listings_present: 20, units_available_sum: 0 }),
        facility({ key: 'facilities_2', name: 'facilities_2', listings_present: 9, listings_available: 9, units_available_sum: 9 }),
      ],
    },
    {
      key: 'fictional_0',
      name_ru: 'districts_4',
      sort_order: 4,
      facilities: [facility({ key: 'operators_10', name: 'facilities_12', listings_present: 3 })],
    },
  ],
}

const states = {
  facility_states: {
    'facilities_1': 'sold_out',
    'facilities_2': 'available',
    'operators_10': 'unknown',
  } as const,
}

describe('DistrictCard', () => {
  const [districts_1, fictional_0] = buildDistricts(overview, states)

  it('shows demand, sold-out badges and facility links', () => {
    const trend = trendFromValues(
      [4, 6, 9],
      ['2026-09-15T00:00:00+02:00', '2026-09-16T00:00:00+02:00', '2026-09-17T00:00:00+02:00'],
      'units',
    )
    wrap(<DistrictCard district={districts_1} trend={trend} trendStatus="ready" now={NOW} />)

    const card = screen.getByRole('article', { name: 'districts_1' })
    expect(within(card).getByRole('button', { name: /Спрос выше среднего/ })).toBeInTheDocument()
    expect(within(card).getByText('Всё занято')).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: 'facilities_1' })).toHaveAttribute(
      'href',
      '/facilities/facilities_1',
    )
    expect(within(card).getAllByRole('meter')).toHaveLength(2)
    expect(within(card).getByRole('img', { name: /Свободные боксы с 15/ })).toBeInTheDocument()
  })

  it('explains districts without published availability instead of showing zeros', () => {
    wrap(<DistrictCard district={fictional_0} trendStatus="ready" now={NOW} />)
    const card = screen.getByRole('article', { name: 'districts_4' })
    expect(within(card).getByText(/не публикуют наличие мест/)).toBeInTheDocument()
    expect(within(card).getByText('Нет точных данных')).toBeInTheDocument()
    // the metric row keeps its rhythm with typographic placeholders instead of vanishing
    expect(within(card).getByText('Занято позиций')).toBeInTheDocument()
    expect(within(card).getAllByText('—').length).toBeGreaterThanOrEqual(2)
  })

  it('offers a retry when the trend failed and says when history is still young', () => {
    const { unmount } = wrap(<DistrictCard district={districts_1} trendStatus="error" now={NOW} />)
    expect(screen.getByRole('button', { name: /повторить/ })).toBeInTheDocument()
    unmount()

    const young = trendFromValues([3, 4], ['2026-09-17T14:00:00+02:00', '2026-09-17T15:00:00+02:00'], 'units')
    wrap(<DistrictCard district={districts_1} trend={young} trendStatus="ready" now={NOW} />)
    expect(screen.getByText(/история копится/)).toBeInTheDocument()
  })
})

describe('MajorEventsFeed', () => {
  const query = (page: Page<StorageEvent> | undefined, extra: Partial<{ isError: boolean; error: unknown }> = {}) => ({
    data: page,
    isPending: page === undefined && !extra.isError,
    isError: false,
    error: null,
    isFetching: false,
    isPlaceholderData: false,
    refetch: () => undefined,
    ...extra,
  })

  const base: Omit<StorageEvent, 'id' | 'type'> = {
    detected_at: '2026-09-17T06:17:56+02:00',
    run_id: 5,
    severity: 'major',
    message: '',
    old_value: { available_count: 1 },
    new_value: { available_count: 0, delta: -1 },
    facility_key: 'facilities_5',
    facility_name: 'facilities_5',
    district_key: 'district_two',
    listing_id: 3,
    listing_external_id: '3',
    listing_name: '8.0 m2',
  }

  it('renders one sentence per change, grouped by day, linking to the facility', () => {
    const items: StorageEvent[] = [
      { ...base, id: 2, type: 'count_changed' },
      { ...base, id: 1, type: 'became_unavailable', new_value: { status: 'rented' } },
    ]
    wrap(<MajorEventsFeed query={query({ total: 2, limit: 14, offset: 0, items })} now={NOW} />)
    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveAttribute('href', '/facilities/facilities_5')
    expect(links[0]).toHaveTextContent(/Сданы все свободные боксы/)
    // each chip carries its own day + time, so the strip needs no per-day headings
    expect(links[0]).toHaveTextContent(/Сегодня/)
  })

  it('shows an explanatory empty state while history is young', () => {
    wrap(
      <MajorEventsFeed
        query={query({ total: 0, limit: 14, offset: 0, items: [] })}
        sparse
        dataSince="2026-09-17T14:28:05+02:00"
        now={NOW}
      />,
    )
    expect(screen.getByText('Важных событий пока нет')).toBeInTheDocument()
    expect(screen.getByText(/Сбор идёт с 17 сентября/)).toBeInTheDocument()
  })

  it('shows an error with retry', () => {
    wrap(<MajorEventsFeed query={query(undefined, { isError: true, error: new Error('boom') })} now={NOW} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Не удалось загрузить события')
    expect(screen.getByRole('button', { name: /Повторить/ })).toBeInTheDocument()
  })
})
