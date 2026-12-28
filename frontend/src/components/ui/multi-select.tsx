import * as Menu from '@radix-ui/react-dropdown-menu'
import { ChevronDown } from 'lucide-react'
import type { ReactNode } from 'react'

import { cn } from '@/lib/cn'

import { DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuSeparator } from './dropdown-menu'

export interface MultiSelectOption<V extends string = string> {
  value: V
  label: ReactNode
  /** Plain text for the trigger summary when label is not a string. */
  text?: string
  /** Optional leading element (StatusDot, swatch). */
  icon?: ReactNode
  count?: number
  disabled?: boolean
}

export interface MultiSelectProps<V extends string = string> {
  /** Selected values; empty array = "all". */
  value: readonly V[]
  onValueChange: (value: V[]) => void
  options: readonly MultiSelectOption<V>[]
  /** Trigger text when nothing is selected, e.g. "Все районы". */
  allLabel: string
  'aria-label': string
  id?: string
  size?: 'sm' | 'md'
  className?: string
  align?: 'start' | 'end'
}

/**
 * Checkbox dropdown for filters with several values (districts, facilities, event groups).
 * Stays open while toggling; empty selection means "all" (pass `value.length ? value : undefined` to hooks).
 *
 *   <MultiSelect aria-label="Район" allLabel="Все районы" value={districts} onValueChange={setDistricts}
 *     options={DISTRICT_ORDER.map(k => ({ value: k, label: districtLabel(k) }))} />
 */
export function MultiSelect<V extends string = string>({
  value,
  onValueChange,
  options,
  allLabel,
  id,
  size = 'md',
  className,
  align = 'start',
  ...aria
}: MultiSelectProps<V>) {
  const selected = options.filter((o) => value.includes(o.value))
  const textOf = (o: MultiSelectOption<V>) => o.text ?? (typeof o.label === 'string' ? o.label : o.value)
  const summary =
    selected.length === 0
      ? allLabel
      : selected.length === 1
        ? textOf(selected[0])
        : `${textOf(selected[0])} +${selected.length - 1}`

  const toggle = (v: V, checked: boolean) => {
    const next = checked ? [...value, v] : value.filter((x) => x !== v)
    // keep option order stable
    onValueChange(options.map((o) => o.value).filter((x) => next.includes(x)))
  }

  return (
    <Menu.Root>
      <Menu.Trigger
        id={id}
        aria-label={`${aria['aria-label']}: ${summary}`}
        className={cn(
          'focus-ring pressable inline-flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-line-strong bg-surface text-left text-fg hover:bg-surface-2',
          size === 'sm' ? 'h-8 px-2.5 text-[13px]' : 'h-9 px-3 text-sm',
          selected.length === 0 && 'text-fg-2',
          className,
        )}
      >
        <span className="min-w-0 truncate">{summary}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          {selected.length > 1 && (
            <span className="num grid h-5 min-w-5 place-items-center rounded-full bg-accent-soft px-1 text-[11px] font-medium text-accent">
              {selected.length}
            </span>
          )}
          <ChevronDown className="size-4 text-fg-3" aria-hidden />
        </span>
      </Menu.Trigger>
      <DropdownMenuContent align={align} className="max-h-[min(var(--radix-dropdown-menu-content-available-height),22rem)] min-w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto scrollbar-thin">
        {/* "Nothing checked = all" was an inferred state with nothing on screen to say so, and no way
            back to it except the «Сбросить выбор» row that only appeared once you had selected
            something. It is now a first-class, always-present option that shows its own tick. */}
        <DropdownMenuCheckboxItem
          checked={value.length === 0}
          onCheckedChange={(checked) => checked === true && onValueChange([])}
          onSelect={(e) => e.preventDefault()}
        >
          <span className="min-w-0 flex-1 truncate font-medium">{allLabel}</span>
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        {options.map((o) => (
          <DropdownMenuCheckboxItem
            key={o.value}
            checked={value.includes(o.value)}
            disabled={o.disabled}
            onCheckedChange={(checked) => toggle(o.value, checked === true)}
            onSelect={(e) => e.preventDefault()}
          >
            {o.icon}
            <span className="min-w-0 flex-1 truncate">{o.label}</span>
            {o.count != null && <span className="num text-xs text-fg-3">{o.count}</span>}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </Menu.Root>
  )
}
