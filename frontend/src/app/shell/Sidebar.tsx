import { LogOut } from 'lucide-react'
import { Link, NavLink, useLocation } from 'react-router-dom'

import { useAuth } from '@/app/auth/AuthProvider'
import { NAV_GROUP_LABELS, NAV_ITEMS, isNavActive, type NavItem } from '@/app/nav'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/cn'

import { Brand } from './Brand'
import { HealthIndicator } from './HealthIndicator'
import { ThemeSwitcher } from './ThemeToggle'

/** Desktop navigation (≥768px): brand, grouped nav, source health, theme, account. */
export function Sidebar() {
  const { pathname } = useLocation()
  const groups = (['market', 'data'] as const).map((g) => ({ key: g, items: NAV_ITEMS.filter((i) => i.group === g) }))

  return (
    <aside
      className="fixed inset-y-0 left-0 z-30 hidden w-[var(--sidebar-w)] flex-col border-r border-line bg-canvas md:flex"
      aria-label="Боковая панель"
    >
      <div className="flex h-[var(--header-h)] shrink-0 items-center px-4">
        <Link to="/" className="focus-ring -mx-1 rounded-lg px-1 py-1" aria-label="Склад·монитор — на обзор">
          <Brand />
        </Link>
      </div>

      <nav className="scrollbar-thin flex-1 overflow-y-auto px-3 pb-4 pt-2" aria-label="Разделы">
        {groups.map((group) => (
          <div key={group.key} className="mb-5 last:mb-0">
            <p className="px-2.5 pb-1.5 text-[11px] font-medium leading-4 text-fg-3">{NAV_GROUP_LABELS[group.key]}</p>
            <ul className="space-y-0.5">
              {group.items.map((item) => (
                <li key={item.path}>
                  <SidebarLink item={item} active={isNavActive(item, pathname)} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="shrink-0 space-y-2 border-t border-line p-3">
        <HealthIndicator />
        <div className="flex items-center justify-between gap-2 px-1">
          <ThemeSwitcher />
          <AccountButton />
        </div>
      </div>
    </aside>
  )
}

function SidebarLink({ item, active }: { item: NavItem; active: boolean }) {
  const Icon = item.icon
  return (
    <NavLink
      to={item.path}
      end={item.path === '/'}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'focus-ring group flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors duration-150',
        active ? 'bg-surface-2 font-medium text-fg shadow-raised' : 'text-fg-2 hover:bg-surface hover:text-fg',
      )}
    >
      <Icon
        className={cn('size-[18px] shrink-0 transition-colors', active ? 'text-accent' : 'text-fg-3 group-hover:text-fg-2')}
        aria-hidden
      />
      <span className="truncate">{item.label}</span>
    </NavLink>
  )
}

function AccountButton() {
  const { user, authEnabled, logout, loggingOut } = useAuth()
  if (!authEnabled) return null
  return (
    <Tooltip content={user?.username ? `Выйти (${user.username})` : 'Выйти'} side="top">
      <Button variant="ghost" size="icon-sm" onClick={() => void logout()} loading={loggingOut} aria-label="Выйти">
        <LogOut aria-hidden />
      </Button>
    </Tooltip>
  )
}
