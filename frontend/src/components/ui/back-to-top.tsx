import { ArrowUp } from 'lucide-react'
import { useEffect, useState } from 'react'

import { cn } from '@/lib/cn'

/**
 * Floating "back to top" for the pages that run to several screens (/events reaches ~9 000px on a
 * phone, /collection ~3 700px on desktop). It appears only once scrolling has actually taken the
 * reader somewhere, sits above the mobile bottom nav, and respects reduced motion.
 */
export function BackToTop({ after = 1200, className }: { after?: number; className?: string }) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > after)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [after])

  if (!visible) return null
  return (
    <button
      type="button"
      onClick={() => {
        const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })
      }}
      className={cn(
        'focus-ring pressable fixed right-4 z-30 inline-flex h-11 items-center gap-1.5 rounded-full border border-line-strong bg-surface-2 px-4 text-[13px] text-fg-2 shadow-popover',
        'bottom-[calc(var(--bottom-nav-h)+1rem)] animate-fade-in hover:text-fg md:bottom-6 lg:right-8',
        className,
      )}
    >
      <ArrowUp className="size-4" aria-hidden />
      Наверх
    </button>
  )
}
