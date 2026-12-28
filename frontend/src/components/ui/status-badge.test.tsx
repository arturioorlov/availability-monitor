import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { StatusBadge } from './status-badge'

const NB = String.fromCharCode(0xa0)

describe('StatusBadge', () => {
  it('shows a Russian label, an icon and the status colour for listing statuses', () => {
    const { container } = render(<StatusBadge status="available" count={3} />)
    expect(screen.getByText('Свободно · 3')).toBeInTheDocument()
    const badge = container.firstElementChild as HTMLElement
    expect(badge.className).toContain('text-available')
    expect(badge.querySelector('svg')).not.toBeNull()
    expect(badge).toHaveAttribute('title', 'Можно арендовать сейчас')
  })

  it('maps every API status to its tone', () => {
    const cases = [
      ['rented', 'Сдано', 'text-soldout'],
      ['waitlist', 'Лист ожидания', 'text-waitlist'],
      ['listed', 'Без статуса', 'text-unknown'],
      ['unknown', 'Нет данных', 'text-unknown'],
    ] as const
    for (const [status, label, tone] of cases) {
      const { container, unmount } = render(<StatusBadge status={status} />)
      expect(screen.getByText(label)).toBeInTheDocument()
      expect((container.firstElementChild as HTMLElement).className).toContain(tone)
      unmount()
    }
  })

  it('shows the release date for reserve_from', () => {
    const { container } = render(<StatusBadge status="reserve_from" availableFrom="2026-10-01" />)
    expect(container.textContent).toBe(`Освободится 1${NB}окт`)
    expect((container.firstElementChild as HTMLElement).className).toContain('text-reserve')
  })

  it('falls back to "Нет данных" for unknown strings', () => {
    render(<StatusBadge status="something-else" />)
    expect(screen.getByText('Нет данных')).toBeInTheDocument()
  })

  it('renders derived facility states', () => {
    const { container } = render(<StatusBadge facilityState="soldout" />)
    expect(screen.getByText('Всё занято')).toBeInTheDocument()
    expect((container.firstElementChild as HTMLElement).className).toContain('text-soldout')
  })

  it('keeps an accessible name when icon-only (never colour-only)', () => {
    render(<StatusBadge status="rented" iconOnly />)
    expect(screen.getByRole('img', { name: 'Сдано' })).toBeInTheDocument()
  })
})
