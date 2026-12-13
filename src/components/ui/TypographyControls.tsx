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

export function lineHeightToInt(lineHeight: number): number {
  return clampInteger(
    Math.round(lineHeight * 100),
    TYPOGRAPHY_LIMITS.lineHeightInt.min,
    TYPOGRAPHY_LIMITS.lineHeightInt.max
  )
}

export function intToLineHeight(value: number): number {
  return (
    clampInteger(
      value,
      TYPOGRAPHY_LIMITS.lineHeightInt.min,
      TYPOGRAPHY_LIMITS.lineHeightInt.max
    ) / 100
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

export interface TypographyControlsProps {
  idPrefix: string
  fontFamily: string
  onFontFamilyChange: (fontFamily: string) => void
  fontSizePx: number
  onFontSizePxChange: (fontSizePx: number) => void
  lineHeight: number
  onLineHeightChange: (lineHeight: number) => void
  layout: 'sidebar' | 'grid'
  fontLabel?: string
}

export function TypographyControls({
  idPrefix,
  fontFamily,
  onFontFamilyChange,
  fontSizePx,
  onFontSizePxChange,
  lineHeight,
  onLineHeightChange,
  layout,
  fontLabel = 'Japanese Serif Font',
}: TypographyControlsProps) {
  const isGrid = layout === 'grid'
  const fontSelectId = `${idPrefix}-jp-font`

  const fontControl = (
    <div className="space-y-field">
      <label
        htmlFor={fontSelectId}
        className={`${isGrid ? 'font-medium' : 'font-semibold'} block`}
      >
        {fontLabel}
      </label>
      <select
        id={fontSelectId}
        value={normalizeReadingFontFamily(fontFamily)}
        onChange={(e) => onFontFamilyChange(e.target.value)}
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

  return (
    <div className={isGrid ? 'grid grid-cols-1 md:grid-cols-3 gap-5 text-xs' : 'space-y-section'}>
      {fontControl}
      <IntegerStepper
        id={`${idPrefix}-font-size`}
        label="Font Size"
        value={fontSizePx}
        min={TYPOGRAPHY_LIMITS.fontSizePx.min}
        max={TYPOGRAPHY_LIMITS.fontSizePx.max}
        step={TYPOGRAPHY_LIMITS.fontSizePx.step}
        unit="px"
        layout={isGrid ? 'stacked' : 'row'}
        onChange={onFontSizePxChange}
      />
      <IntegerStepper
        id={`${idPrefix}-line-height`}
        label="Line Height"
        value={lineHeightToInt(lineHeight)}
        min={TYPOGRAPHY_LIMITS.lineHeightInt.min}
        max={TYPOGRAPHY_LIMITS.lineHeightInt.max}
        step={TYPOGRAPHY_LIMITS.lineHeightInt.step}
        layout={isGrid ? 'stacked' : 'row'}
        onChange={(next) => onLineHeightChange(intToLineHeight(next))}
      />
    </div>
  )
}
