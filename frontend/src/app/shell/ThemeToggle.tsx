import { Monitor, Moon, Sun } from 'lucide-react'

import { useTheme, type ThemePreference } from '@/app/providers/ThemeProvider'
import { Button } from '@/components/ui/button'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Tooltip } from '@/components/ui/tooltip'

const OPTIONS = [
  { value: 'system', label: <Monitor aria-hidden />, ariaLabel: 'Как в системе' },
  { value: 'light', label: <Sun aria-hidden />, ariaLabel: 'Светлая тема' },
  { value: 'dark', label: <Moon aria-hidden />, ariaLabel: 'Тёмная тема' },
] as const

/** System / light / dark (sidebar, "Ещё" sheet). */
export function ThemeSwitcher({ fullWidth, className }: { fullWidth?: boolean; className?: string }) {
  const { preference, setPreference } = useTheme()
  return (
    <SegmentedControl<ThemePreference>
      aria-label="Тема оформления"
      size="sm"
      value={preference}
      onValueChange={setPreference}
      options={OPTIONS}
      fullWidth={fullWidth}
      className={className}
    />
  )
}

/** Single icon button: dark ↔ light. */
export function ThemeToggleButton({ className }: { className?: string }) {
  const { resolvedTheme, toggle } = useTheme()
  const label = resolvedTheme === 'dark' ? 'Светлая тема' : 'Тёмная тема'
  return (
    <Tooltip content={label}>
      <Button variant="ghost" size="icon" onClick={toggle} aria-label={label} className={className}>
        {resolvedTheme === 'dark' ? <Sun aria-hidden /> : <Moon aria-hidden />}
      </Button>
    </Tooltip>
  )
}
