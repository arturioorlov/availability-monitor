import type { CSSProperties, HTMLAttributes } from 'react'

import { cn } from '@/lib/cn'

/** Shimmering placeholder block. Size it with classes: <Skeleton className="h-4 w-24" />. */
export function Skeleton({ className, style, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden
      className={cn('animate-shimmer rounded-md', className)}
      style={{
        backgroundColor: 'var(--skeleton)',
        backgroundImage: 'linear-gradient(90deg, transparent 0%, var(--skeleton-shine) 50%, transparent 100%)',
        backgroundSize: '200% 100%',
        backgroundRepeat: 'no-repeat',
        ...style,
      }}
      {...props}
    />
  )
}

/** Lines of text. */
export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div className={cn('space-y-2', className)} aria-hidden>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className="h-3.5" style={{ width: `${i === lines - 1 ? 60 : 100 - i * 6}%` }} />
      ))}
    </div>
  )
}

/** Matches <KpiTile> dimensions. */
export function KpiTileSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn('rounded-xl border border-line bg-surface p-4 sm:p-5', className)} aria-hidden>
      <Skeleton className="h-3.5 w-28" />
      <Skeleton className="mt-3 h-8 w-20" />
      <Skeleton className="mt-3 h-3 w-36" />
    </div>
  )
}

/** Chart area placeholder; pass the chart's height so layout doesn't jump. */
export function ChartSkeleton({ height = 240, className }: { height?: number; className?: string }) {
  const bars = [38, 52, 45, 60, 58, 70, 64, 76, 72, 80, 74, 86]
  return (
    <div className={cn('relative flex items-end gap-2 overflow-hidden px-1', className)} style={{ height }} aria-hidden>
      {bars.map((h, i) => (
        <Skeleton key={i} className="flex-1 rounded-t-sm rounded-b-none" style={{ height: `${h}%` } as CSSProperties} />
      ))}
    </div>
  )
}

/** Table placeholder. */
export function TableSkeleton({ rows = 6, columns = 5, className }: { rows?: number; columns?: number; className?: string }) {
  return (
    <div className={cn('divide-y divide-line', className)} aria-hidden>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex items-center gap-4 px-4 py-3">
          {Array.from({ length: columns }, (_, c) => (
            <Skeleton key={c} className="h-3.5" style={{ flex: c === 0 ? 2 : 1, opacity: 1 - r * 0.08 }} />
          ))}
        </div>
      ))}
    </div>
  )
}

/** Grid of card placeholders. */
export function CardGridSkeleton({ count = 6, className, cardHeight = 160 }: { count?: number; className?: string; cardHeight?: number }) {
  return (
    <div className={cn('grid gap-3 sm:grid-cols-2 xl:grid-cols-3', className)} aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="rounded-xl border border-line bg-surface p-4" style={{ height: cardHeight }}>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="mt-2 h-3 w-1/3" />
          <Skeleton className="mt-6 h-2 w-full" />
          <Skeleton className="mt-2 h-2 w-4/5" />
        </div>
      ))}
    </div>
  )
}

/** Whole-page placeholder used as the route Suspense fallback. */
export function PageSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Загрузка">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <KpiTileSkeleton key={i} />
        ))}
      </div>
      <div className="rounded-xl border border-line bg-surface p-5">
        <Skeleton className="h-4 w-40" />
        <ChartSkeleton className="mt-5" height={220} />
      </div>
    </div>
  )
}
