import { animate } from 'motion'
import { useLayoutEffect, useRef } from 'react'

import { usePrefersReducedMotion } from '@/lib/hooks'

export interface AnimatedNumberProps {
  value: number
  /** Formats intermediate and final values, e.g. formatInt or formatNok. */
  format: (n: number) => string
  /** Count up from 0 on first mount (default true). */
  fromZero?: boolean
  durationMs?: number
  className?: string
}

/**
 * Number that counts to its new value (KPI refresh). Writes textContent directly, so animation
 * frames don't re-render React; screen readers get the final value only. Reduced motion: no count.
 */
export function AnimatedNumber({ value, format, fromZero = true, durationMs = 700, className }: AnimatedNumberProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const previous = useRef<number | null>(null)
  const reduced = usePrefersReducedMotion()

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const from = previous.current ?? (fromZero ? 0 : value)
    previous.current = value
    if (reduced || from === value) {
      el.textContent = format(value)
      return
    }
    const isInt = Number.isInteger(value) && Number.isInteger(from)
    el.textContent = format(from)
    const controls = animate(from, value, {
      duration: durationMs / 1000,
      ease: [0.23, 1, 0.32, 1],
      onUpdate: (latest) => {
        el.textContent = format(isInt ? Math.round(latest) : latest)
      },
      onComplete: () => {
        el.textContent = format(value)
      },
    })
    return () => {
      controls.stop()
      el.textContent = format(value)
    }
  }, [value, format, fromZero, durationMs, reduced])

  return (
    <span className={className}>
      <span ref={ref} aria-hidden>
        {format(value)}
      </span>
      <span className="sr-only">{format(value)}</span>
    </span>
  )
}
