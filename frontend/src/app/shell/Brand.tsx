import { cn } from '@/lib/cn'

/**
 * Brand mark: a storage-unit silhouette (roof + roller door) with a small "available" light.
 * Stroke uses the accent; the light uses the status green so the mark echoes the data language.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-7 shrink-0', className)} aria-hidden>
      <rect x="0.5" y="0.5" width="31" height="31" rx="8.5" style={{ fill: 'var(--surface-2)', stroke: 'var(--line-strong)' }} />
      <path
        d="M8 13.2 16 9l8 4.2V23a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1z"
        fill="none"
        style={{ stroke: 'var(--accent)' }}
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path d="M12 24v-6h8v6M12 20.5h8" fill="none" style={{ stroke: 'var(--accent)' }} strokeWidth="1.6" strokeLinejoin="round" />
      <circle cx="16" cy="14.6" r="1.55" style={{ fill: 'var(--available)' }} />
    </svg>
  )
}

/** "Склад·монитор" wordmark with the mark. */
export function Brand({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <BrandMark />
      {!compact && (
        <span className="text-[15px] font-semibold tracking-[-0.02em] text-fg">
          Склад<span className="px-[1px] text-accent">·</span>монитор
        </span>
      )}
    </span>
  )
}
