/**
 * Browser session (spec §5.1): cookie `storagemon_session`, checked with GET /api/auth/me.
 *
 *   const { status, user, logout } = useAuth()
 *
 * status: 'loading' | 'authenticated' | 'anonymous' | 'error' (me failed for another reason, e.g. offline).
 * A 401 from any protected endpoint drops the cached session and sends the user to /login?next=…
 * (handler registered with setUnauthorizedHandler; the API layer never shows a Basic dialog).
 */
import { useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { setUnauthorizedHandler, type ApiError } from '@/api/client'
import { useLogout, useMe } from '@/api/hooks'
import { qk } from '@/api/keys'
import type { AuthUser } from '@/api/types'
import { toast } from '@/components/ui/toaster'

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous' | 'error'

interface AuthContextValue {
  status: AuthStatus
  user: AuthUser | null
  /** false when the backend runs without credentials (dev): no login page, no logout. */
  authEnabled: boolean
  error: ApiError | null
  retry: () => void
  logout: () => Promise<void>
  loggingOut: boolean
}

const AuthContext = createContext<AuthContextValue | null>(null)

/** Only same-app paths are allowed as post-login redirects. */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/login')) return '/'
  return next
}

export function loginPathFor(location: { pathname: string; search: string; hash?: string }): string {
  const next = `${location.pathname}${location.search}${location.hash ?? ''}`
  return next === '/' || next.startsWith('/login') ? '/login' : `/login?next=${encodeURIComponent(next)}`
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()
  const me = useMe()
  const logoutMutation = useLogout()

  // Latest location for the 401 handler without re-registering it on every navigation.
  const locationRef = useRef(location)
  useEffect(() => {
    locationRef.current = location
  }, [location])

  useEffect(() => {
    let notified = false
    setUnauthorizedHandler(() => {
      const wasLoggedIn = Boolean(queryClient.getQueryData<AuthUser | null>(qk.me()))
      void queryClient.cancelQueries({ predicate: (q) => q.queryKey[1] !== 'auth' })
      queryClient.removeQueries({ predicate: (q) => q.queryKey[1] !== 'auth' })
      queryClient.setQueryData(qk.me(), null)
      if (!locationRef.current.pathname.startsWith('/login')) {
        if (wasLoggedIn && !notified) {
          notified = true
          toast.info('Сессия истекла', { description: 'Войдите снова, чтобы продолжить.' })
          window.setTimeout(() => {
            notified = false
          }, 5000)
        }
        navigate(loginPathFor(locationRef.current), { replace: true })
      }
    })
    return () => setUnauthorizedHandler(null)
  }, [queryClient, navigate])

  const logout = useCallback(async () => {
    await logoutMutation.mutateAsync()
    navigate('/login', { replace: true })
  }, [logoutMutation, navigate])

  const value = useMemo<AuthContextValue>(() => {
    const data = me.data
    let status: AuthStatus
    if (me.isPending) status = 'loading'
    else if (me.isError && data === undefined) status = 'error'
    else if (data && (data.username || data.auth_enabled === false)) status = 'authenticated'
    else status = 'anonymous'
    return {
      status,
      user: data ?? null,
      authEnabled: data ? data.auth_enabled !== false : true,
      error: me.error ?? null,
      retry: () => void me.refetch(),
      logout,
      loggingOut: logoutMutation.isPending,
    }
  }, [me, logout, logoutMutation.isPending])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
