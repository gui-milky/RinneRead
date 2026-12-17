import { useEffect, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import {
  READING_FONTS,
  TYPOGRAPHY_LIMITS,
  normalizeReadingFontFamily,
} from '@/theme/appearance'

/** Strips everything except ASCII digits so keyboard input stays strictly integer-only. */
export function sanitizeIntegerDraft(raw: string): string {
  return raw.replace(/[^0-9]/g, '')
}

export function clampInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}

export function stepInteger(current: number, delta: number, min: number, max: number): number {
  return clampInteger(current + delta, min, max)
}

export function ratioToInt(value: number, minInt: number, maxInt: number): number {
  return clampInteger(Math.round(value * 100), minInt, maxInt)
}

export function intToRatio(value: number, minInt: number, maxInt: number): number {
  return clampInteger(value, minInt, maxInt) / 100
}

export function lineHeightToInt(lineHeight: number): number {
  return ratioToInt(
    lineHeight,
    TYPOGRAPHY_LIMITS.lineHeightInt.min,
    TYPOGRAPHY_LIMITS.lineHeightInt.max
  )
}

export function intToLineHeight(value: number): number {
  return intToRatio(
    value,
    TYPOGRAPHY_LIMITS.lineHeightInt.min,
    TYPOGRAPHY_LIMITS.lineHeightInt.max
  )
}

export function paragraphSpacingToInt(paragraphSpacingEm: number): number {
  return ratioToInt(
    paragraphSpacingEm,
    TYPOGRAPHY_LIMITS.paragraphSpacingInt.min,
    TYPOGRAPHY_LIMITS.paragraphSpacingInt.max
  )
}

export function intToParagraphSpacing(value: number): number {
  return intToRatio(
    value,
    TYPOGRAPHY_LIMITS.paragraphSpacingInt.min,
    TYPOGRAPHY_LIMITS.paragraphSpacingInt.max
  )
}

export interface IntegerStepperProps {
  id: string
  label: string
  value: number
  min: number
  max: number
  step: number
  unit?: string
  layout?: 'row' | 'stacked'
  onChange: (next: number) => void
}

export function IntegerStepper({
  id,
  label,
  value,
  min,
  max,
  step,
  unit,
  layout = 'row',
  onChange,
}: IntegerStepperProps) {
  const [draft, setDraft] = useState(() => String(value))

  useEffect(() => {
    setDraft(String(value))
  }, [value])

  const commitDraft = () => {
    if (!draft) {
      setDraft(String(value))
      return
    }
    const parsed = Number.parseInt(draft, 10)
    if (Number.isNaN(parsed)) {
      setDraft(String(value))
      return
    }
    const clamped = clampInteger(parsed, min, max)
    setDraft(String(clamped))
    if (clamped !== value) {
      onChange(clamped)
    }
  }

  const handleStep = (delta: number) => {
    const base = draft ? Number.parseInt(draft, 10) : value
    const next = stepInteger(Number.isNaN(base) ? value : base, delta, min, max)
    setDraft(String(next))
    if (next !== value) {
      onChange(next)
    }
  }

  const control = (
    <div
      className={`flex items-stretch rounded-ui-control border overflow-hidden ${
        layout === 'row' ? 'w-24 shrink-0' : 'w-full'
      }`}
      style={{
        backgroundColor: 'var(--bg-elevated)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex-1 min-w-0 flex items-center px-2.5 gap-1">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          aria-label={label}
          value={draft}
          onChange={(e) => setDraft(sanitizeIntegerDraft(e.target.value))}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              handleStep(step)
            } else if (e.key === 'ArrowDown') {
              e.preventDefault()
              handleStep(-step)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              commitDraft()
            } else if (e.key === 'Escape') {
              setDraft(String(value))
            }
          }}
          className="w-full min-w-0 py-1.5 text-xs tabular-nums text-right bg-transparent outline-none"
          style={{ color: 'var(--ink-primary)' }}
        />
        {unit && (
          <span className="text-[11px] shrink-0 select-none" style={{ color: 'var(--ink-tertiary)' }}>
            {unit}
          </span>
        )}
      </div>

      <div
        className="flex flex-col border-l w-6 shrink-0"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <button
          type="button"
          onClick={() => handleStep(step)}
          disabled={value >= max}
          aria-label={`Increase ${label}`}
          className="flex-1 flex items-center justify-center border-b cursor-pointer hover:bg-[var(--bg-subtle)] disabled:opacity-35 disabled:cursor-not-allowed"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--ink-secondary)',
          }}
        >
          <ChevronUp className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => handleStep(-step)}
          disabled={value <= min}
          aria-label={`Decrease ${label}`}
          className="flex-1 flex items-center justify-center cursor-pointer hover:bg-[var(--bg-subtle)] disabled:opacity-35 disabled:cursor-not-allowed"
          style={{ color: 'var(--ink-secondary)' }}
        >
          <ChevronDown className="w-3 h-3" />
        </button>
      </div>
    </div>
  )

  if (layout === 'stacked') {
    return (
      <div className="space-y-field">
        <label htmlFor={id} className="font-medium block">
          {label}
        </label>
        {control}
      </div>
    )
  }

  return (
    <div className="flex items-center justify-between gap-3">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      {control}
    </div>
  )
}

export interface ReaderTypographyValues {
  fontFamily: string
  fontSizePx: number
  lineHeight: number
  paragraphSpacingEm: number
  marginTopPx: number
  marginBottomPx: number
  marginHorizontalPx: number
}

export interface NumericTypographyField {
  key: Exclude<keyof ReaderTypographyValues, 'fontFamily'>
  idSuffix: string
  label: string
  min: number
  max: number
  step: number
  unit?: string
  toDisplay?: (stored: number) => number
  fromDisplay?: (displayed: number) => number
}

export const FONT_FIELD_LABEL = 'Font'

export const NUMERIC_TYPOGRAPHY_FIELDS: readonly NumericTypographyField[] = [
  {
    key: 'fontSizePx',
    idSuffix: 'font-size',
    label: 'Font Size',
    unit: 'px',
    ...TYPOGRAPHY_LIMITS.fontSizePx,
  },
  {
    key: 'lineHeight',
    idSuffix: 'line-height',
    label: 'Line Height',
    ...TYPOGRAPHY_LIMITS.lineHeightInt,
    toDisplay: lineHeightToInt,
    fromDisplay: intToLineHeight,
  },
  {
    key: 'paragraphSpacingEm',
    idSuffix: 'paragraph-spacing',
    label: 'Paragraph Spacing',
    ...TYPOGRAPHY_LIMITS.paragraphSpacingInt,
    toDisplay: paragraphSpacingToInt,
    fromDisplay: intToParagraphSpacing,
  },
  {
    key: 'marginTopPx',
    idSuffix: 'margin-top',
    label: 'Top Margin',
    unit: 'px',
    ...TYPOGRAPHY_LIMITS.marginTopPx,
  },
  {
    key: 'marginBottomPx',
    idSuffix: 'margin-bottom',
    label: 'Bottom Margin',
    unit: 'px',
    ...TYPOGRAPHY_LIMITS.marginBottomPx,
  },
  {
    key: 'marginHorizontalPx',
    idSuffix: 'margin-horizontal',
    label: 'Left & Right Margin',
    unit: 'px',
    ...TYPOGRAPHY_LIMITS.marginHorizontalPx,
  },
] as const

export interface TypographyControlsProps {
  idPrefix: string
  values: ReaderTypographyValues
  onChange: (patch: Partial<ReaderTypographyValues>) => void
  layout: 'sidebar' | 'grid'
}

export function TypographyControls({
  idPrefix,
  values,
  onChange,
  layout,
}: TypographyControlsProps) {
  const isGrid = layout === 'grid'
  const fontSelectId = `${idPrefix}-jp-font`

  const fontControl = (
    <div className="space-y-field">
      <label
        htmlFor={fontSelectId}
        className={`${isGrid ? 'font-medium' : 'font-semibold'} block`}
      >
        {FONT_FIELD_LABEL}
      </label>
      <select
        id={fontSelectId}
        value={normalizeReadingFontFamily(values.fontFamily)}
        onChange={(e) => onChange({ fontFamily: e.target.value })}
        className={`w-full text-xs border rounded-ui-control ${isGrid ? 'px-3 py-2' : 'px-2.5 py-1.5'}`}
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--ink-primary)',
        }}
      >
        {READING_FONTS.map((f) => (
          <option key={f.id} value={f.value}>
            {f.label}
          </option>
        ))}
      </select>
    </div>
  )

  const steppers = NUMERIC_TYPOGRAPHY_FIELDS.map((field) => {
    const storedValue = values[field.key]
    const displayedValue = field.toDisplay ? field.toDisplay(storedValue) : storedValue
    return (
      <IntegerStepper
        key={field.key}
        id={`${idPrefix}-${field.idSuffix}`}
        label={field.label}
        value={displayedValue}
        min={field.min}
        max={field.max}
        step={field.step}
        unit={field.unit}
        layout={isGrid ? 'stacked' : 'row'}
        onChange={(next) =>
          onChange({
            [field.key]: field.fromDisplay ? field.fromDisplay(next) : next,
          })
        }
      />
    )
  })

  if (isGrid) {
    return (
      <div className="space-y-section text-xs">
        {fontControl}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-5">{steppers}</div>
      </div>
    )
  }

  return (
    <div className="space-y-section">
      {fontControl}
      {steppers}
    </div>
  )
}
