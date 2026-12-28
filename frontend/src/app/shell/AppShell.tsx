import { Suspense, useEffect } from 'react'
import { Outlet, useLocation } from 'react-router-dom'

import { navItemFor } from '@/app/nav'
import { PageSkeleton } from '@/components/ui/skeleton'

import { BottomNav } from './BottomNav'
import { Header } from './Header'
import { useDocumentTitle, usePageTitleOverride } from './page-title'
import { RouteErrorBoundary } from './RouteErrorBoundary'
import { Sidebar } from './Sidebar'

/**
 * Authenticated layout: sidebar (md+) / bottom tab bar (mobile), sticky header, page outlet.
 * Pages render inside a max-width container with vertical rhythm left to the page (use `space-y-8`).
 * Route change: 260 ms fade + 6 px rise (enter only, so navigation never waits on an exit).
 */
export function AppShell() {
  const location = useLocation()
  const override = usePageTitleOverride()
  const title = override ?? navItemFor(location.pathname)?.title ?? 'Склад·монитор'
  useDocumentTitle(title)

  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [location.pathname])

  return (
    <div className="min-h-dvh bg-canvas">
      <a
        href="#main"
        className="focus-ring sr-only z-50 rounded-lg bg-surface-2 px-3 py-2 text-sm text-fg focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Перейти к содержимому
      </a>
      <Sidebar />
      <div className="flex min-h-dvh flex-col md:pl-[var(--sidebar-w)]">
        <Header title={title} />
        <main
          id="main"
          tabIndex={-1}
          className="flex-1 outline-none pb-[calc(var(--bottom-nav-h)+env(safe-area-inset-bottom)+1.5rem)] md:pb-10"
        >
          <div key={location.pathname} className="mx-auto w-full max-w-[1440px] animate-page-in px-4 pt-5 sm:px-6 sm:pt-6 lg:px-8">
            <RouteErrorBoundary resetKey={location.pathname}>
              <Suspense fallback={<PageSkeleton />}>
                <Outlet />
              </Suspense>
            </RouteErrorBoundary>
          </div>
        </main>
      </div>
      <BottomNav />
    </div>
  )
}
