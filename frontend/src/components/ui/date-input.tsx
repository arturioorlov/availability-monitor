/**
 * Russian-format date field: shows and accepts ДД.ММ.ГГГГ, stores ISO `YYYY-MM-DD`.
 *
 * `<input type="date">` renders in the *browser's* locale, not the page's, so in a Chromium started
 * in en-US the only date on an otherwise fully Russian screen read «09/17/2026» — which a Russian
 * reader parses as an invalid month. `lang="ru"` on <html> and on the input does not change it.
 * A masked text field is locale-proof and keeps the ISO value the API expects.
 *
 *   <DateInput value={draft.observed_on} max={osloToday()} onChange={(iso) => set('observed_on', iso)} />
 */
import { forwardRef, useEffect, useState, type InputHTMLAttributes } from 'react'

import { cn } from '@/lib/cn'

import { Input } from './input'

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** "2026-09-17" → "17.09.2026"; anything else → "". */
export function isoToRu(iso: string | null | undefined): string {
  const m = ISO_RE.exec(iso ?? '')
  return m ? `${m[3]}.${m[2]}.${m[1]}` : ''
}

/** "17.09.2026" → "2026-09-17"; incomplete or impossible dates → null. */
export function ruToIso(text: string): string | null {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text.trim())
  if (!m) return null
  const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  // reject 31.02.2026 and friends
  const probe = new Date(`${iso}T12:00:00Z`)
  if (Number.isNaN(probe.getTime()) || probe.getUTCDate() !== day || probe.getUTCMonth() + 1 !== month) return null
  return iso
}

/** Digits only, dots inserted as the user types: "17092026" → "17.09.2026". */
function mask(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8)
  const parts = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)].filter((p) => p.length > 0)
  return parts.join('.')
}

export interface DateInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'size'> {
  /** ISO `YYYY-MM-DD`, or '' when empty. */
  value: string
  /** Called with a valid ISO date, or '' while the field is empty or incomplete. */
  onChange: (iso: string) => void
  size?: 'sm' | 'md' | 'lg'
  invalid?: boolean
}

export const DateInput = forwardRef<HTMLInputElement, DateInputProps>(function DateInput(
  { value, onChange, className, invalid, ...props },
  ref,
) {
  const [text, setText] = useState(() => isoToRu(value))

  // follow external resets (form cleared, draft restored) without fighting the user's typing
  useEffect(() => {
    setText((prev) => (ruToIso(prev) === value ? prev : isoToRu(value)))
  }, [value])

  return (
    <Input
      ref={ref}
      inputMode="numeric"
      autoComplete="off"
      placeholder="ДД.ММ.ГГГГ"
      maxLength={10}
      value={text}
      invalid={invalid}
      className={cn('num', className)}
      onChange={(e) => {
        const next = mask(e.target.value)
        setText(next)
        onChange(ruToIso(next) ?? '')
      }}
      {...props}
    />
  )
})
