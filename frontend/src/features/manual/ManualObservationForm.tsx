/**
 * Mystery-shopper / manual observation form (spec §4.7). Used by /manual and /facilities/:key.
 *
 *   <ManualObservationForm onSuccess={() => setOpen(false)} onCancel={() => setOpen(false)} />
 *   <ManualObservationForm facilityKey={key} lockFacility />      // facility page
 *
 * Validates on the client (required fields, numbers, dates), maps server 422 errors onto fields,
 * posts with useCreateManualObservation (which refreshes manual-observation lists) and shows a toast.
 */
import * as SelectPrimitive from '@radix-ui/react-select'
import { Plus, Trash2 } from 'lucide-react'
import { useId, useMemo, useState, type FormEvent } from 'react'

import { describeApiError } from '@/api/client'
import { useCreateManualObservation, useOverview } from '@/api/hooks'
import { MANUAL_METHODS, type ManualMethod, type ManualObservation, type ManualObservationInput, type ManualPriceEntry } from '@/api/types'
import { Button } from '@/components/ui/button'
import { DateInput } from '@/components/ui/date-input'
import { Field, Input, Textarea } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectRoot, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/toaster'
import { cn } from '@/lib/cn'
import { formatDateLong, osloToday } from '@/lib/format'
import { MANUAL_METHOD_LABELS } from '@/lib/i18n'

const SUMMARY_MAX = 500
const TEXT_MAX = 16_000

export interface ManualObservationFormProps {
  /** Preselected facility. */
  facilityKey?: string
  /** Hide the facility picker (facility page). */
  lockFacility?: boolean
  onSuccess?: (observation: ManualObservation) => void
  onCancel?: () => void
  submitLabel?: string
  className?: string
}

export interface PriceRowDraft {
  id: number
  size: string
  price: string
  note: string
}

export interface ManualDraft {
  facility_key: string
  observed_on: string
  method: ManualMethod
  summary: string
  availability_text: string
  prices: PriceRowDraft[]
  capacity_units: string
  capacity_m2: string
  notes: string
}

export type FormErrors = Partial<Record<keyof ManualDraft | 'form', string>> & { priceRows?: Record<number, string> }

let rowSeq = 0
const emptyRow = (): PriceRowDraft => ({ id: ++rowSeq, size: '', price: '', note: '' })

export function initialManualDraft(facilityKey?: string): ManualDraft {
  return {
    facility_key: facilityKey ?? '',
    observed_on: osloToday(),
    method: 'call',
    summary: '',
    availability_text: '',
    prices: [emptyRow()],
    capacity_units: '',
    capacity_m2: '',
    notes: '',
  }
}

/** "4,5" → 4.5; "" → null; invalid → NaN. */
export function parseDecimal(input: string): number | null {
  const s = input.replace(/\s+/g, '').replace(',', '.')
  if (s === '') return null
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : Number.NaN
}

/** Pure validation + payload building (unit-testable). */
export function validateManualDraft(
  draft: ManualDraft,
  today: string = osloToday(),
): { errors: FormErrors; payload: ManualObservationInput | null } {
  const errors: FormErrors = {}
  const priceRows: Record<number, string> = {}

  if (!draft.facility_key) errors.facility_key = 'Выберите площадку'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.observed_on)) errors.observed_on = 'Укажите дату'
  else if (draft.observed_on > today) errors.observed_on = 'Дата не может быть в будущем'
  if (!MANUAL_METHODS.includes(draft.method)) errors.method = 'Выберите способ'

  const summary = draft.summary.trim()
  if (!summary) errors.summary = 'Кратко опишите, что узнали'
  else if (summary.length > SUMMARY_MAX) errors.summary = `Не больше ${SUMMARY_MAX} символов`

  if (draft.availability_text.length > TEXT_MAX) errors.availability_text = 'Слишком длинный текст'
  if (draft.notes.length > TEXT_MAX) errors.notes = 'Слишком длинный текст'

  const prices: ManualPriceEntry[] = []
  for (const row of draft.prices) {
    const size = parseDecimal(row.size)
    const price = parseDecimal(row.price)
    const note = row.note.trim()
    if (size === null && price === null && !note) continue
    if (size !== null && (Number.isNaN(size) || size <= 0)) priceRows[row.id] = 'Площадь — положительное число, например 4,5'
    else if (price === null && !note) priceRows[row.id] = 'Укажите цену'
    else if (price !== null && (Number.isNaN(price) || price <= 0)) priceRows[row.id] = 'Цена — положительное число в kr'
    else prices.push({ size_m2: size, price_nok: price === null ? null : Math.round(price), note: note || null })
  }
  if (Object.keys(priceRows).length) errors.priceRows = priceRows

  const units = parseDecimal(draft.capacity_units)
  if (units !== null && (Number.isNaN(units) || units < 0 || !Number.isInteger(units)))
    errors.capacity_units = 'Целое число боксов'
  const m2 = parseDecimal(draft.capacity_m2)
  if (m2 !== null && (Number.isNaN(m2) || m2 < 0)) errors.capacity_m2 = 'Число м²'

  const hasErrors = Object.keys(errors).length > 0
  if (hasErrors) return { errors, payload: null }
  return {
    errors,
    payload: {
      facility_key: draft.facility_key,
      observed_on: draft.observed_on,
      method: draft.method,
      summary,
      availability_text: draft.availability_text.trim() || null,
      prices: prices.length ? prices : null,
      capacity_units: units,
      capacity_m2: m2,
      notes: draft.notes.trim() || null,
    },
  }
}

export function ManualObservationForm({
  facilityKey,
  lockFacility = false,
  onSuccess,
  onCancel,
  submitLabel = 'Сохранить наблюдение',
  className,
}: ManualObservationFormProps) {
  const overview = useOverview()
  const create = useCreateManualObservation()
  const [draft, setDraft] = useState<ManualDraft>(() => initialManualDraft(facilityKey))
  const [errors, setErrors] = useState<FormErrors>({})
  const formId = useId()

  const facilityGroups = useMemo(
    () =>
      (overview.data?.districts ?? [])
        .slice()
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((d) => ({
          key: d.key,
          label: d.name_ru,
          facilities: d.facilities.filter((f) => f.active).map((f) => ({ key: f.key, name: f.name })),
        }))
        .filter((g) => g.facilities.length > 0),
    [overview.data],
  )
  const facilityName =
    facilityGroups.flatMap((g) => g.facilities).find((f) => f.key === draft.facility_key)?.name ?? draft.facility_key

  const set = <K extends keyof ManualDraft>(key: K, value: ManualDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }))
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }))
  }

  const setRow = (id: number, patch: Partial<PriceRowDraft>) => {
    setDraft((d) => ({ ...d, prices: d.prices.map((r) => (r.id === id ? { ...r, ...patch } : r)) }))
    if (errors.priceRows?.[id]) {
      setErrors((e) => {
        const rows = { ...e.priceRows }
        delete rows[id]
        return { ...e, priceRows: rows }
      })
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const { errors: found, payload } = validateManualDraft(draft)
    setErrors(found)
    if (!payload) {
      // focus the first invalid control after the errors render
      window.requestAnimationFrame(() => {
        document.querySelector<HTMLElement>(`[data-form="${formId}"] [aria-invalid="true"]`)?.focus()
      })
      return
    }
    create.mutate(payload, {
      onSuccess: (saved) => {
        toast.success('Наблюдение сохранено', {
          description: `${saved.facility_name || facilityName} · ${formatDateLong(saved.observed_on)}`,
        })
        setDraft(initialManualDraft(lockFacility ? draft.facility_key : facilityKey))
        setErrors({})
        onSuccess?.(saved)
      },
      onError: (err) => {
        const fields = err.fieldErrors()
        const mapped: FormErrors = {}
        for (const [k, msg] of Object.entries(fields)) {
          if (k in draft) mapped[k as keyof ManualDraft] = `Сервер: ${msg}`
        }
        mapped.form = describeApiError(err)
        setErrors(mapped)
        toast.error('Не удалось сохранить', { description: describeApiError(err) })
      },
    })
  }

  const summaryLeft = SUMMARY_MAX - draft.summary.length

  return (
    // @container: the form lives both in a narrow side card (/manual, ~24rem) and in a wide sheet, so the
    // price and capacity rows follow the form's own width rather than the viewport's.
    <form data-form={formId} onSubmit={onSubmit} noValidate className={cn('@container space-y-5', className)}>
      <div className="grid gap-4 sm:grid-cols-2">
        {!lockFacility && (
          <Field label="Площадка" required error={errors.facility_key} className="sm:col-span-2">
            <FacilitySelect
              value={draft.facility_key}
              onChange={(v) => set('facility_key', v)}
              groups={facilityGroups}
              loading={overview.isPending}
              invalid={Boolean(errors.facility_key)}
            />
          </Field>
        )}

        <Field label="Дата" required error={errors.observed_on} hint="сегодня или раньше">
          <DateInput value={draft.observed_on} max={osloToday()} onChange={(v) => set('observed_on', v)} />
        </Field>

        <Field label="Способ" required error={errors.method}>
          <Select<ManualMethod>
            value={draft.method}
            onValueChange={(v) => set('method', v)}
            options={MANUAL_METHODS.map((m) => ({ value: m, label: MANUAL_METHOD_LABELS[m] }))}
            invalid={Boolean(errors.method)}
          />
        </Field>

        <Field
          label="Что узнали"
          required
          error={errors.summary}
          hint={
            summaryLeft < 80
              ? `Осталось ${Math.max(0, summaryLeft)} символов`
              : 'Одной фразой, например: «свободных 6 м² нет, лист ожидания ~2 недели»'
          }
          className="sm:col-span-2"
        >
          {/* short enough to fit the field: the long example lives in the hint under it */}
          <Input
            value={draft.summary}
            maxLength={SUMMARY_MAX + 50}
            placeholder="Например: свободных 6 м² нет"
            onChange={(e) => set('summary', e.target.value)}
          />
        </Field>

        <Field label="Доступность" optional error={errors.availability_text} className="sm:col-span-2">
          <Textarea
            rows={2}
            value={draft.availability_text}
            placeholder="Какие размеры свободны, когда освобождаются"
            onChange={(e) => set('availability_text', e.target.value)}
          />
        </Field>
      </div>

      <fieldset className="space-y-2">
        <legend className="flex items-baseline gap-1.5 text-[13px] font-medium text-fg-2">
          Цены <span className="text-xs font-normal text-fg-3">необязательно</span>
        </legend>
        <div className="space-y-2">
          {draft.prices.map((row, i) => {
            const rowError = errors.priceRows?.[row.id]
            const errId = `${formId}-price-${row.id}`
            return (
              <div key={row.id} className="space-y-1">
                <div className="grid grid-cols-[1fr_1fr_auto] gap-2 @md:grid-cols-[7rem_8rem_1fr_auto]">
                  <Input
                    aria-label={`Площадь, м², строка ${i + 1}`}
                    inputMode="decimal"
                    placeholder="м²"
                    value={row.size}
                    invalid={Boolean(rowError)}
                    aria-describedby={rowError ? errId : undefined}
                    onChange={(e) => setRow(row.id, { size: e.target.value })}
                  />
                  <Input
                    aria-label={`Цена в месяц, kr, строка ${i + 1}`}
                    inputMode="numeric"
                    placeholder="kr/мес"
                    value={row.price}
                    invalid={Boolean(rowError)}
                    aria-describedby={rowError ? errId : undefined}
                    onChange={(e) => setRow(row.id, { price: e.target.value })}
                  />
                  <Input
                    aria-label={`Комментарий к цене, строка ${i + 1}`}
                    placeholder="комментарий"
                    value={row.note}
                    className="col-span-2 row-start-2 @md:col-span-1 @md:row-start-auto"
                    onChange={(e) => setRow(row.id, { note: e.target.value })}
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Удалить строку ${i + 1}`}
                    className="col-start-3 row-start-1 @md:col-start-4"
                    disabled={draft.prices.length === 1 && !row.size && !row.price && !row.note}
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        prices: d.prices.length === 1 ? [emptyRow()] : d.prices.filter((r) => r.id !== row.id),
                      }))
                    }
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
                {rowError && (
                  <p id={errId} role="alert" className="text-xs text-danger">
                    {rowError}
                  </p>
                )}
              </div>
            )
          })}
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 text-fg-2"
          onClick={() => setDraft((d) => ({ ...d, prices: [...d.prices, emptyRow()] }))}
        >
          <Plus aria-hidden />
          Добавить цену
        </Button>
      </fieldset>

      <div className="grid gap-4 @md:grid-cols-2">
        <Field label="Вместимость, боксов" optional error={errors.capacity_units}>
          <Input inputMode="numeric" value={draft.capacity_units} onChange={(e) => set('capacity_units', e.target.value)} />
        </Field>
        <Field label="Вместимость, м²" optional error={errors.capacity_m2}>
          <Input inputMode="decimal" value={draft.capacity_m2} onChange={(e) => set('capacity_m2', e.target.value)} />
        </Field>
        <Field label="Заметки" optional error={errors.notes} className="@md:col-span-2">
          <Textarea rows={3} value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
        </Field>
      </div>

      {errors.form && (
        <p role="alert" className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-[13px] text-fg">
          {errors.form}
        </p>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onCancel && (
          <Button variant="ghost" onClick={onCancel} disabled={create.isPending}>
            Отмена
          </Button>
        )}
        <Button type="submit" variant="primary" loading={create.isPending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}

interface FacilitySelectProps {
  value: string
  onChange: (v: string) => void
  groups: { key: string; label: string; facilities: { key: string; name: string }[] }[]
  loading: boolean
  invalid: boolean
  id?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
  'aria-required'?: boolean
}

/** Facilities grouped by district. Receives id/aria props from <Field>. */
function FacilitySelect({ value, onChange, groups, loading, invalid, ...aria }: FacilitySelectProps) {
  return (
    <SelectRoot value={value || undefined} onValueChange={onChange} disabled={loading && groups.length === 0}>
      <SelectTrigger {...aria} invalid={invalid}>
        <SelectValue placeholder={loading ? 'Загрузка площадок…' : 'Выберите площадку'} />
      </SelectTrigger>
      <SelectContent>
        {groups.map((g) => (
          <SelectGroup key={g.key}>
            <SelectPrimitive.Label className="px-2.5 pb-1 pt-2 text-xs font-medium text-fg-3">{g.label}</SelectPrimitive.Label>
            {g.facilities.map((f) => (
              <SelectItem key={f.key} value={f.key}>
                {f.name}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </SelectRoot>
  )
}
