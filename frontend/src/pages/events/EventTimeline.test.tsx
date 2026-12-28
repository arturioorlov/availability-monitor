import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import type { EventType, StorageEvent } from '@/api/types'
import { TooltipProvider } from '@/components/ui/tooltip'

import { buildTimeline } from './events-model'
import { EventTimeline } from './EventTimeline'

let seq = 100
function ev(partial: Partial<StorageEvent> & { type: EventType; detected_at: string }): StorageEvent {
  seq += 1
  return {
    id: seq,
    run_id: 1,
    severity: 'info',
    message: 'technical',
    old_value: null,
    new_value: null,
    facility_key: 'facilities_2',
    facility_name: 'facilities_2',
    district_key: 'districts_1',
    listing_id: null,
    listing_external_id: null,
    listing_name: null,
    ...partial,
  }
}

function renderTimeline(events: StorageEvent[], now = new Date('2026-09-17T18:00:00+02:00')) {
  return render(
    <MemoryRouter>
      <TooltipProvider>
        <EventTimeline days={buildTimeline(events)} now={now} districtNames={new Map([['districts_1', 'districts_1']])} />
      </TooltipProvider>
    </MemoryRouter>,
  )
}

describe('EventTimeline', () => {
  it('renders day headings, Russian sentences and facility deep links', () => {
    renderTimeline([
      ev({ type: 'became_available', detected_at: '2026-09-17T14:28:00+02:00', severity: 'major', listing_name: 'Large 6 m2' }),
      ev({ type: 'price_changed', detected_at: '2026-09-16T09:00:00+02:00', old_value: { price_nok: 1419 }, new_value: { price_nok: 1429 } }),
    ])
    expect(screen.getByRole('heading', { name: /Сегодня/ })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /Вчера/ })).toBeInTheDocument()
    // Testing Library normalises NBSP to a plain space
    expect(screen.getByText('Освободился бокс 6 м²')).toBeInTheDocument()
    expect(screen.getByText(/Цена 1.419 → 1.429.kr/)).toBeInTheDocument()
    const links = screen.getAllByRole('link', { name: 'facilities_2' })
    expect(links[0]).toHaveAttribute('href', '/facilities/facilities_2')
    // The tail carries the district on every row, and a group chip only for the groups worth
    // spotting in a 100-row scan: «доступность» and «каталог» are what the icon and sentence say.
    expect(screen.getAllByText('цены').length).toBeGreaterThan(0)
    expect(screen.queryByText('доступность')).not.toBeInTheDocument()
    expect(screen.getAllByText('districts_1').length).toBeGreaterThan(0)
  })

  it('collapses baseline events behind a disclosure button', () => {
    renderTimeline([
      ev({ type: 'baseline', detected_at: '2026-09-17T14:29:00+02:00', facility_key: 'sample_annex', facility_name: 'operators_10', new_value: { listings: 3, available: 0 } }),
      ev({ type: 'baseline', detected_at: '2026-09-17T14:28:00+02:00', facility_key: 'district_two', facility_name: 'operators_6', new_value: { listings: 4, available: 4 } }),
    ])
    const toggle = screen.getByRole('button', { name: /Начало наблюдения на 2 площадках/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    const list = document.getElementById(toggle.getAttribute('aria-controls') ?? '')
    expect(list).not.toBeNull()
    expect(list).not.toBeVisible()

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(list).toBeVisible()
    expect(within(list as HTMLElement).getByRole('link', { name: 'operators_6' })).toHaveAttribute('href', '/facilities/district_two')
    expect(within(list as HTMLElement).getByText('4 позиции, свободно 4')).toBeInTheDocument()
  })
})
