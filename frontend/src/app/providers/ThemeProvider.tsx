/**
 * Theme: preference 'system' | 'dark' | 'light' persisted in localStorage ('storagemon-theme');
 * resolved theme stamped on <html data-theme>. index.html runs the same logic before first paint.
 *
 *   const { preference, resolvedTheme, setPreference, toggle } = useTheme()
 *
 * The DOM attribute is updated synchronously before subscribers re-render, so code that reads CSS
 * variables during render (charts, map) always sees the new theme's values.
 */
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react'

export type ThemePreference = 'system' | 'dark' | 'light'
export type ResolvedTheme = 'dark' | 'light'

const STORAGE_KEY = 'storagemon-theme'
const listeners = new Set<() => void>()

function readPreference(): ThemePreference {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY)
    return v === 'dark' || v === 'light' || v === 'system' ? v : 'system'
  } catch {
    return 'system'
  }
}

function systemTheme(): ResolvedTheme {
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

let preference: ThemePreference = typeof window === 'undefined' ? 'system' : readPreference()
let resolved: ResolvedTheme = typeof window === 'undefined' ? 'dark' : resolve(preference)

function resolve(p: ThemePreference): ResolvedTheme {
  return p === 'system' ? systemTheme() : p
}

function apply() {
  resolved = resolve(preference)
  const root = document.documentElement
  root.dataset.theme = resolved
  root.style.colorScheme = resolved
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#15191d' : '#f4f6f8')
  listeners.forEach((l) => l())
}

function setPreference(next: ThemePreference) {
  preference = next
  try {
    window.localStorage.setItem(STORAGE_KEY, next)
  } catch {
    // private mode: keep the in-memory preference
  }
  apply()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

interface ThemeContextValue {
  preference: ThemePreference
  resolvedTheme: ResolvedTheme
  setPreference: (p: ThemePreference) => void
  /** dark ↔ light (leaves "system" mode). */
  toggle: () => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const pref = useSyncExternalStore(subscribe, () => preference, () => 'system' as ThemePreference)
  const resolvedTheme = useSyncExternalStore(subscribe, () => resolved, () => 'dark' as ResolvedTheme)

  useEffect(() => {
    apply()
    const mql = window.matchMedia('(prefers-color-scheme: light)')
    const onChange = () => {
      if (preference === 'system') apply()
    }
    mql.addEventListener('change', onChange)
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        preference = readPreference()
        apply()
      }
    }
    window.addEventListener('storage', onStorage)
    return () => {
      mql.removeEventListener('change', onChange)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const value = useMemo<ThemeContextValue>(
    () => ({
      preference: pref,
      resolvedTheme,
      setPreference,
      toggle: () => setPreference(resolved === 'dark' ? 'light' : 'dark'),
    }),
    [pref, resolvedTheme],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>')
  return ctx
}
