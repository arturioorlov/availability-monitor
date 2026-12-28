/**
 * /login — finished page (spec §4.1): username + password, error states, session cookie (30 days).
 * Redirects to ?next= (same-app paths only) after login, or immediately when already logged in.
 */
import { Eye, EyeOff, LogIn } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'

import { describeApiError } from '@/api/client'
import { useLogin } from '@/api/hooks'
import { safeNextPath, useAuth } from '@/app/auth/AuthProvider'
import { FullscreenSplash } from '@/app/auth/RequireAuth'
import { Brand } from '@/app/shell/Brand'
import { useDocumentTitle } from '@/app/shell/page-title'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'
import { formatCount } from '@/lib/format'

export default function LoginPage() {
  useDocumentTitle('Вход')
  const { status } = useAuth()
  const [params] = useSearchParams()
  const next = safeNextPath(params.get('next'))

  if (status === 'loading') return <FullscreenSplash />
  if (status === 'authenticated') return <Navigate to={next} replace />

  return (
    <main className="relative isolate grid min-h-dvh place-items-center overflow-hidden bg-canvas px-4 py-10">
      <FjordContours />
      <div className="w-full max-w-[22rem] animate-page-in">
        <div className="mb-8 flex justify-center">
          <Brand />
        </div>
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-raised sm:p-7">
          <h1 className="text-lg font-semibold tracking-[-0.015em] text-fg">Вход</h1>
          <p className="mt-1 text-[13px] leading-5 text-fg-3">Мониторинг рынка хранения в Example City.</p>
          <LoginForm next={next} />
        </div>
        <p className="mt-6 text-center text-xs text-fg-3">Сессия сохраняется на 30 дней на этом устройстве.</p>
      </div>
    </main>
  )
}

function LoginForm({ next }: { next: string }) {
  const navigate = useNavigate()
  const login = useLogin()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [touched, setTouched] = useState(false)
  const usernameRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const errorId = useId()

  useEffect(() => {
    usernameRef.current?.focus()
  }, [])

  const missingUser = touched && !username.trim()
  const missingPassword = touched && !password

  const error = login.error
  const errorText = error
    ? error.status === 401
      ? 'Неверный логин или пароль.'
      : error.status === 429
        ? error.retryAfterS
          ? `Слишком много попыток. Попробуйте через ${formatCount(Math.max(1, Math.ceil(error.retryAfterS / 60)), ['минуту', 'минуты', 'минут'])}.`
          : 'Слишком много попыток. Подождите несколько минут.'
        : describeApiError(error)
    : null

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (!username.trim()) {
      usernameRef.current?.focus()
      return
    }
    if (!password) {
      passwordRef.current?.focus()
      return
    }
    login.mutate(
      { username: username.trim(), password },
      {
        onSuccess: () => navigate(next, { replace: true }),
        onError: (err) => {
          if (err.status === 401) {
            // the banner already explains the failure; don't also flag the cleared field as "missing"
            setTouched(false)
            setPassword('')
            passwordRef.current?.focus()
          }
        },
      },
    )
  }

  return (
    <form className="mt-6 space-y-4" onSubmit={onSubmit} noValidate aria-describedby={errorText ? errorId : undefined}>
      <Field label="Логин" error={missingUser ? 'Введите логин' : null}>
        <Input
          ref={usernameRef}
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          size="lg"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
      </Field>

      <Field label="Пароль" error={missingPassword ? 'Введите пароль' : null}>
        <PasswordInput
          inputRef={passwordRef}
          value={password}
          onChange={setPassword}
          visible={showPassword}
          onToggle={() => setShowPassword((v) => !v)}
        />
      </Field>

      {errorText && (
        <p
          id={errorId}
          role="alert"
          className="animate-fade-in rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-[13px] leading-5 text-fg"
        >
          {errorText}
        </p>
      )}

      <Button type="submit" variant="primary" size="lg" className="w-full" loading={login.isPending}>
        <LogIn aria-hidden />
        Войти
      </Button>
    </form>
  )
}

interface PasswordInputProps {
  inputRef: RefObject<HTMLInputElement | null>
  value: string
  onChange: (v: string) => void
  visible: boolean
  onToggle: () => void
  id?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
  'aria-required'?: boolean
}

/** Password field with a show/hide toggle; receives a11y props from <Field>. */
function PasswordInput({ inputRef, value, onChange, visible, onToggle, ...aria }: PasswordInputProps) {
  return (
    <div className="relative">
      <Input
        ref={inputRef}
        {...aria}
        name="password"
        type={visible ? 'text' : 'password'}
        autoComplete="current-password"
        size="lg"
        className="pr-11"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        onClick={onToggle}
        className="focus-ring absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-lg text-fg-3 hover:text-fg"
        aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}
        aria-pressed={visible}
      >
        {visible ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
      </button>
    </div>
  )
}

/**
 * Quiet contour lines (fjord bathymetry) behind the login card. Decorative.
 *
 * The mask used to be opaque at the CENTRE, so a curve ran horizontally straight through the card at
 * the «Логин» field's vertical middle and emerged on both sides — a strikethrough across the
 * composition rather than background texture. It is now a ring: the curves die out before they reach
 * the card and fade again at the frame edge. They are also all --line-strong now; teal is the
 * primary action's colour on this page and nothing else should compete for it.
 */
function FjordContours() {
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute inset-0 -z-10 size-full [mask-image:radial-gradient(ellipse_at_center,transparent_34%,black_60%,transparent_92%)]"
      viewBox="0 0 800 600"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
    >
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <path
          key={i}
          d={`M-40 ${120 + i * 48} C 120 ${60 + i * 52}, 260 ${230 + i * 34}, 420 ${160 + i * 46} S 700 ${90 + i * 55}, 860 ${170 + i * 44}`}
          style={{ stroke: 'var(--line-strong)' }}
          strokeWidth={1}
        />
      ))}
    </svg>
  )
}
