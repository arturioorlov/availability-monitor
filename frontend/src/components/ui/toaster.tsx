import { Toaster as SonnerToaster, toast } from 'sonner'

import { useTheme } from '@/app/providers/ThemeProvider'

/**
 * Mounted once in App. Call `toast` anywhere:
 *   toast.success('Запуск запрошен', { description: 'Сборщик начнёт в течение минуты' })
 *   toast.error('Не удалось сохранить', { description: describeApiError(err) })
 */
export function Toaster() {
  const { resolvedTheme } = useTheme()
  return (
    <SonnerToaster
      theme={resolvedTheme}
      position="bottom-right"
      offset={16}
      mobileOffset={{ bottom: 'calc(var(--bottom-nav-h) + 12px)' }}
      gap={8}
      visibleToasts={4}
      closeButton
      toastOptions={{
        classNames: {
          toast:
            '!rounded-xl !border !border-line-strong !bg-surface-2 !text-fg !shadow-popover !font-sans !text-sm !gap-2.5 !items-start',
          title: '!font-medium !text-fg',
          description: '!text-fg-3 !text-[13px]',
          success: '[&_[data-icon]]:!text-available',
          error: '[&_[data-icon]]:!text-danger',
          warning: '[&_[data-icon]]:!text-reserve',
          info: '[&_[data-icon]]:!text-accent',
          closeButton: '!bg-surface-3 !border-line-strong !text-fg-2',
          actionButton: '!bg-accent !text-on-accent',
        },
      }}
    />
  )
}

export { toast }
