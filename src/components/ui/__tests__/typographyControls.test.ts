import { describe, expect, it } from 'vitest'
import {
  clampInteger,
  intToLineHeight,
  lineHeightToInt,
  sanitizeIntegerDraft,
  stepInteger,
} from '@/components/ui/TypographyControls'

describe('TypographyControls integer helpers', () => {
  it('strips non-digit characters so keyboard input remains strictly integer-only', () => {
    expect(sanitizeIntegerDraft('20.5')).toBe('205')
    expect(sanitizeIntegerDraft('-18px')).toBe('18')
    expect(sanitizeIntegerDraft('2e4')).toBe('24')
    expect(sanitizeIntegerDraft('abc')).toBe('')
  })

  it('clamps and steps integer values within bounds', () => {
    expect(clampInteger(12, 15, 30)).toBe(15)
    expect(clampInteger(42, 15, 30)).toBe(30)
    expect(clampInteger(22.6, 15, 30)).toBe(23)
    expect(stepInteger(20, 1, 15, 30)).toBe(21)
    expect(stepInteger(30, 1, 15, 30)).toBe(30)
    expect(stepInteger(15, -1, 15, 30)).toBe(15)
    expect(stepInteger(200, 10, 160, 260)).toBe(210)
    expect(stepInteger(260, 10, 160, 260)).toBe(260)
  })

  it('converts line height cleanly between float ratio and integer scale without % drift', () => {
    expect(lineHeightToInt(1.6)).toBe(160)
    expect(lineHeightToInt(2.0)).toBe(200)
    expect(lineHeightToInt(2.6)).toBe(260)
    expect(intToLineHeight(160)).toBe(1.6)
    expect(intToLineHeight(200)).toBe(2.0)
    expect(intToLineHeight(260)).toBe(2.6)
    expect(intToLineHeight(999)).toBe(2.6)
    expect(intToLineHeight(100)).toBe(1.6)
  })
})
