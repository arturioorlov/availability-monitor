import { Navigate, Outlet, useLocation } from 'react-router-dom'

import { BrandMark } from '@/app/shell/Brand'
import { Spinner } from '@/components/ui/button'
import { ErrorState } from '@/components/ui/states'

import { loginPathFor, useAuth } from './AuthProvider'

/** Gate for every route except /login. */
export function RequireAuth() {
  const { status, error, retry } = useAuth()
  const location = useLocation()

  if (status === 'loading') return <FullscreenSplash />
  if (status === 'anonymous') return <Navigate to={loginPathFor(location)} replace />
  if (status === 'error') {
    return (
      <main className="grid min-h-dvh place-items-center bg-canvas px-4">
        <ErrorState
          error={error}
          title="Не удалось проверить вход"
          onRetry={retry}
          className="max-w-md"
        />
      </main>
    )
  }
  return <Outlet />
}

/** Neutral first-paint screen while the session is checked (no layout flash of the shell). */
export function FullscreenSplash() {
  return (
    <main className="grid min-h-dvh place-items-center bg-canvas" role="status" aria-label="Загрузка">
      <div className="flex animate-fade-in flex-col items-center gap-4 text-fg-3 [animation-delay:150ms]">
        <BrandMark className="size-9" />
        <Spinner className="size-4" />
      </div>
    </main>
  )
}
