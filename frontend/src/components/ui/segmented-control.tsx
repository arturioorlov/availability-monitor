import * as ToggleGroup from '@radix-ui/react-toggle-group'
import { motion } from 'motion/react'
import { useId, type ReactNode } from 'react'

import { cn } from '@/lib/cn'
import { usePrefersReducedMotion } from '@/lib/hooks'

export interface SegmentOption<V extends string> {
  value: V
  label: ReactNode
  icon?: ReactNode
  /** Small count after the label. */
  count?: number
  disabled?: boolean
  /** aria-label when label is icon-only. */
  ariaLabel?: string
}

export interface SegmentedControlProps<V extends string> {
  value: V
  onValueChange: (value: V) => void
  options: readonly SegmentOption<V>[]
  'aria-label': string
  size?: 'sm' | 'md'
  /** Stretch segments to fill the width (mobile). */
  fullWidth?: boolean
  className?: string
}

/**
 * Single-choice toggle for 2–5 options (time range, grouping, view mode). Arrow keys move focus.
 *   <SegmentedControl aria-label="Период" value={range} onValueChange={setRange}
 *     options={[{ value: '7d', label: '7 дней' }, { value: '30d', label: '30 дней' }]} />
 */
export function SegmentedControl<V extends string>({
  value,
  onValueChange,
  options,
  size = 'md',
  fullWidth,
  className,
  ...aria
}: SegmentedControlProps<V>) {
  const layoutId = useId()
  const reduced = usePrefersReducedMotion()
  return (
    <ToggleGroup.Root
      type="single"
      value={value}
      onValueChange={(v) => v && onValueChange(v as V)}
      aria-label={aria['aria-label']}
      className={cn(
        'inline-flex items-center gap-0.5 rounded-lg border border-line bg-inset p-0.5',
        fullWidth && 'flex w-full',
        className,
      )}
    >
      {options.map((o) => {
        const active = o.value === value
        return (
          <ToggleGroup.Item
            key={o.value}
            value={o.value}
            disabled={o.disabled}
            aria-label={o.ariaLabel}
            className={cn(
              'focus-ring relative inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-colors duration-150',
              'disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4',
              size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-[13px]',
              active ? 'text-fg' : 'text-fg-3 hover:text-fg-2',
              fullWidth && 'flex-1',
            )}
          >
            {active && (
              <motion.span
                layoutId={`seg-${layoutId}`}
                className="absolute inset-0 rounded-md border border-line-strong bg-surface-3 shadow-raised"
                transition={reduced ? { duration: 0 } : { type: 'spring', duration: 0.28, bounce: 0.12 }}
                aria-hidden
              />
            )}
            <span className="relative inline-flex items-center gap-1.5">
              {o.icon}
              {o.label}
              {o.count != null && <span className="num text-fg-3">{o.count}</span>}
            </span>
          </ToggleGroup.Item>
        )
      })}
    </ToggleGroup.Root>
  )
}
