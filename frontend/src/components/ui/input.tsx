import * as LabelPrimitive from '@radix-ui/react-label'
import {
  forwardRef,
  useId,
  type ComponentPropsWithoutRef,
  type ElementRef,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react'
import { cloneElement, isValidElement } from 'react'

import { cn } from '@/lib/cn'

const fieldBase = [
  // The dark-theme resting border composited to #1c2024 on a #16191d card — effectively invisible, so
  // only the autofocused field read as a field. A field must look like a field before you touch it.
  'w-full min-w-0 rounded-lg border border-line-strong bg-surface text-fg placeholder:text-fg-4',
  'dark:border-[color-mix(in_oklab,var(--fg)_20%,transparent)]',
  'transition-[border-color,box-shadow,background-color] duration-150',
  'hover:border-[color-mix(in_oklab,var(--fg)_22%,transparent)]',
  'focus-visible:border-accent focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/40',
  'disabled:cursor-not-allowed disabled:opacity-50',
  'aria-[invalid=true]:border-danger aria-[invalid=true]:focus-visible:ring-danger/30',
]

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: 'sm' | 'md' | 'lg'
  invalid?: boolean
  /** Icon inside the left edge (e.g. <Search/>). */
  leading?: ReactNode
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, size = 'md', invalid, leading, ...props },
  ref,
) {
  const input = (
    <input
      ref={ref}
      aria-invalid={invalid || props['aria-invalid'] || undefined}
      className={cn(
        fieldBase,
        size === 'sm' && 'h-8 px-2.5 text-[13px]',
        size === 'md' && 'h-9 px-3 text-sm',
        size === 'lg' && 'h-11 px-3.5 text-[15px]',
        leading && (size === 'sm' ? 'pl-8' : 'pl-9'),
        className,
      )}
      {...props}
    />
  )
  if (!leading) return input
  return (
    <div className="relative w-full min-w-0">
      <span className="pointer-events-none absolute inset-y-0 left-0 flex w-9 items-center justify-center text-fg-3 [&_svg]:size-4">
        {leading}
      </span>
      {input}
    </div>
  )
})

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ className, invalid, rows = 3, ...props }, ref) {
  return (
    <textarea
      ref={ref}
      rows={rows}
      aria-invalid={invalid || props['aria-invalid'] || undefined}
      className={cn(fieldBase, 'min-h-20 resize-y px-3 py-2 text-sm leading-relaxed', className)}
      {...props}
    />
  )
})

export const Label = forwardRef<ElementRef<typeof LabelPrimitive.Root>, ComponentPropsWithoutRef<typeof LabelPrimitive.Root>>(
  function Label({ className, ...props }, ref) {
    return <LabelPrimitive.Root ref={ref} className={cn('text-[13px] font-medium leading-5 text-fg-2', className)} {...props} />
  },
)

export interface FieldProps {
  label: ReactNode
  /** Single form control; receives id, aria-describedby and aria-invalid automatically. */
  children: ReactElement<Record<string, unknown>>
  hint?: ReactNode
  error?: string | null
  required?: boolean
  optional?: boolean
  className?: string
  id?: string
}

/**
 * Label + control + hint/error with correct a11y wiring.
 *   <Field label="Площадка" error={errors.facility} required><Input … /></Field>
 */
export function Field({ label, children, hint, error, required, optional, className, id }: FieldProps) {
  const autoId = useId()
  const controlId = id ?? (children.props.id as string | undefined) ?? `f-${autoId}`
  const hintId = hint ? `${controlId}-hint` : undefined
  const errorId = error ? `${controlId}-error` : undefined
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined

  const control = isValidElement(children)
    ? cloneElement(children, {
        id: controlId,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
        'aria-required': required || undefined,
      })
    : children

  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      {/* One marking system: forms here are mostly optional, so optional fields are the ones labelled.
          `required` still reaches assistive tech through aria-required on the control. */}
      <Label htmlFor={controlId} className="flex items-baseline gap-1.5">
        {label}
        {optional && <span className="text-xs font-normal text-fg-3">необязательно</span>}
      </Label>
      {control}
      {error ? (
        <p id={errorId} className="text-xs leading-4 text-danger" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-xs leading-4 text-fg-3">
          {hint}
        </p>
      ) : null}
    </div>
  )
}
