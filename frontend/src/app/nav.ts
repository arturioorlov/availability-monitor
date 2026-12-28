/**
 * Navigation and route titles. The shell header shows `title` of the matching entry; pages can
 * override it with usePageTitle() (e.g. the facility name on /facilities/:key).
 */
import {
  CalendarClock,
  ClipboardPen,
  LayoutDashboard,
  RadioTower,
  Tags,
  Warehouse,
  type LucideIcon,
} from 'lucide-react'

export interface NavItem {
  path: string
  /** Sidebar / tab label. */
  label: string
  /** Header title (h1). */
  title: string
  icon: LucideIcon
  group: 'market' | 'data'
  /** Shown in the mobile bottom bar; the rest goes to "Ещё". */
  primaryOnMobile: boolean
}

export const NAV_ITEMS: readonly NavItem[] = [
  { path: '/', label: 'Обзор', title: 'Обзор рынка', icon: LayoutDashboard, group: 'market', primaryOnMobile: true },
  { path: '/facilities', label: 'Площадки', title: 'Площадки', icon: Warehouse, group: 'market', primaryOnMobile: true },
  { path: '/events', label: 'События', title: 'События', icon: CalendarClock, group: 'market', primaryOnMobile: true },
  { path: '/prices', label: 'Цены', title: 'Цены', icon: Tags, group: 'market', primaryOnMobile: true },
  { path: '/collection', label: 'Сбор данных', title: 'Сбор данных', icon: RadioTower, group: 'data', primaryOnMobile: false },
  { path: '/manual', label: 'Ручные наблюдения', title: 'Ручные наблюдения', icon: ClipboardPen, group: 'data', primaryOnMobile: false },
]

export const NAV_GROUP_LABELS: Record<NavItem['group'], string> = {
  market: 'Рынок',
  data: 'Данные',
}

export const APP_NAME = 'Склад·монитор'

/** Nav entry for a pathname ("/facilities/facilities_2" → Площадки). */
export function navItemFor(pathname: string): NavItem | undefined {
  if (pathname === '/' || pathname === '') return NAV_ITEMS[0]
  return NAV_ITEMS.filter((i) => i.path !== '/').find((i) => pathname === i.path || pathname.startsWith(`${i.path}/`))
}

export function isNavActive(item: NavItem, pathname: string): boolean {
  return navItemFor(pathname)?.path === item.path
}
