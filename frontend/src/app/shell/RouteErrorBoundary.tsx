import { RefreshCw, TriangleAlert } from 'lucide-react'
import { Component, type ErrorInfo, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'

interface Props {
  children: ReactNode
  /** Changing this value (e.g. the pathname) clears the error. */
  resetKey?: string
}

interface State {
  error: Error | null
}

/** A lazy chunk that fails to load usually means a new deploy replaced the hashed files. */
function isChunkLoadError(error: Error): boolean {
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(
    error.message,
  )
}

/** Catches render errors of one page so the shell (navigation) stays usable. */
export class RouteErrorBoundary extends Component<Props, State> {
  override state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page crashed', error, info.componentStack)
  }

  override componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null })
  }

  override render() {
    const { error } = this.state
    if (!error) return this.props.children
    const chunk = isChunkLoadError(error)
    return (
      <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-20 text-center">
        <span className="grid size-10 place-items-center rounded-xl border border-danger-line bg-danger-soft text-danger">
          <TriangleAlert className="size-5" aria-hidden />
        </span>
        <p className="text-[15px] font-medium text-fg">{chunk ? 'Вышло обновление дашборда' : 'Страница не отобразилась'}</p>
        <p className="text-[13px] leading-5 text-fg-3">
          {chunk
            ? 'Перезагрузите страницу, чтобы открыть новую версию.'
            : 'Произошла ошибка в интерфейсе. Попробуйте ещё раз или перезагрузите страницу.'}
        </p>
        <div className="mt-1 flex gap-2">
          {!chunk && (
            <Button variant="secondary" size="sm" onClick={() => this.setState({ error: null })}>
              Повторить
            </Button>
          )}
          <Button variant={chunk ? 'primary' : 'ghost'} size="sm" onClick={() => window.location.reload()}>
            <RefreshCw aria-hidden />
            Перезагрузить
          </Button>
        </div>
      </div>
    )
  }
}
