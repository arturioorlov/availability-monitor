import { Fragment, type ReactNode } from 'react'

import { cn } from '@/lib/cn'

const NBSP = String.fromCharCode(0xa0)
/** Short parts never break inside ("последнее 2 дня / назад"); longer ones may wrap. */
const SHORT_PART = 32

/**
 * "districts_4 · 2 наблюдения · последнее 2 дня назад" as inline text: when it wraps, the separator
 * stays glued (NBSP) to the first word of its part instead of dangling at the end of a line.
 */
export function MetaLine({ parts, className }: { parts: readonly ReactNode[]; className?: string }) {
  const visible = parts.filter((p) => p != null && p !== false && p !== '')
  return (
    <p className={cn('text-[13px] leading-5 text-fg-3', className)}>
      {visible.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && ' '}
          <span className={cn(typeof part === 'string' && part.length <= SHORT_PART && 'whitespace-nowrap')}>
            {i > 0 && <span aria-hidden>{`·${NBSP}`}</span>}
            {part}
          </span>
        </Fragment>
      ))}
    </p>
  )
}
