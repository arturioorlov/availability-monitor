import { ChevronRight, Ellipsis, LogOut } from 'lucide-react'
import { useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'

import { useAuth } from '@/app/auth/AuthProvider'
import { NAV_ITEMS, isNavActive } from '@/app/nav'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent } from '@/components/ui/dialog'
import { cn } from '@/lib/cn'

import { HealthIndicator } from './HealthIndicator'
import { ThemeSwitcher } from './ThemeToggle'

/** Mobile tab bar (<768px): 4 primary sections + "Ещё" sheet with the rest, theme and logout. */
export function BottomNav() {
  const { pathname } = useLocation()
  const [moreOpen, setMoreOpen] = useState(false)
  const primary = NAV_ITEMS.filter((i) => i.primaryOnMobile)
  const secondary = NAV_ITEMS.filter((i) => !i.primaryOnMobile)
  const secondaryActive = secondary.some((i) => isNavActive(i, pathname))

  return (
    <>
      <nav
        aria-label="Разделы"
        className={cn(
          'fixed inset-x-0 bottom-0 z-30 border-t border-line md:hidden',
          'bg-[color-mix(in_oklab,var(--canvas)_90%,transparent)] backdrop-blur-md',
          'pb-[env(safe-area-inset-bottom)]',
        )}
      >
        <ul className="mx-auto grid h-[var(--bottom-nav-h)] max-w-lg grid-cols-5 px-1">
          {primary.map((item) => {
            const active = isNavActive(item, pathname)
            const Icon = item.icon
            return (
              <li key={item.path} className="min-w-0">
                <NavLink
                  to={item.path}
                  end={item.path === '/'}
                  aria-current={active ? 'page' : undefined}
                  className="focus-ring flex h-full flex-col items-center justify-center gap-1 rounded-lg active:bg-surface-2"
                >
                  <Icon className={cn('size-[22px]', active ? 'text-accent' : 'text-fg-3')} strokeWidth={active ? 2.1 : 1.8} aria-hidden />
                  <span className={cn('max-w-full truncate text-[11px] leading-none', active ? 'font-medium text-fg' : 'text-fg-3')}>
                    {item.label}
                  </span>
                </NavLink>
              </li>
            )
          })}
          <li className="min-w-0">
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              className="focus-ring flex h-full w-full flex-col items-center justify-center gap-1 rounded-lg active:bg-surface-2"
            >
              <Ellipsis className={cn('size-[22px]', secondaryActive ? 'text-accent' : 'text-fg-3')} aria-hidden />
              <span className={cn('text-[11px] leading-none', secondaryActive ? 'font-medium text-fg' : 'text-fg-3')}>Ещё</span>
            </button>
          </li>
        </ul>
      </nav>

      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="bottom" title="Ещё" className="pb-[env(safe-area-inset-bottom)]">
          <MoreMenu onNavigate={() => setMoreOpen(false)} />
        </SheetContent>
      </Sheet>
    </>
  )
}

function MoreMenu({ onNavigate }: { onNavigate: () => void }) {
  const { pathname } = useLocation()
  const { user, authEnabled, logout, loggingOut } = useAuth()
  const secondary = NAV_ITEMS.filter((i) => !i.primaryOnMobile)
  return (
    <div className="space-y-5">
      <ul className="overflow-hidden rounded-xl border border-line">
        {secondary.map((item) => {
          const Icon = item.icon
          const active = isNavActive(item, pathname)
          return (
            <li key={item.path} className="border-b border-line last:border-0">
              <Link
                to={item.path}
                onClick={onNavigate}
                aria-current={active ? 'page' : undefined}
                className="focus-ring flex h-12 items-center gap-3 px-4 text-[15px] text-fg active:bg-surface-2"
              >
                <Icon className={cn('size-5', active ? 'text-accent' : 'text-fg-3')} aria-hidden />
                <span className="flex-1">{item.label}</span>
                <ChevronRight className="size-4 text-fg-4" aria-hidden />
              </Link>
            </li>
          )
        })}
      </ul>

      <div onClick={onNavigate} className="rounded-xl border border-line">
        <HealthIndicator className="px-4 py-3" />
      </div>

      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-fg-2">Тема</span>
        <ThemeSwitcher />
      </div>

      {authEnabled && (
        <Button variant="secondary" size="lg" className="w-full" onClick={() => void logout()} loading={loggingOut}>
          <LogOut aria-hidden />
          Выйти{user?.username ? ` (${user.username})` : ''}
        </Button>
      )}
    </div>
  )
}
