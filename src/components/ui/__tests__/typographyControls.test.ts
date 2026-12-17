import { describe, expect, it } from 'vitest'
import {
  FONT_FIELD_LABEL,
  NUMERIC_TYPOGRAPHY_FIELDS,
  clampInteger,
  intToLineHeight,
  intToParagraphSpacing,
  intToRatio,
  lineHeightToInt,
  paragraphSpacingToInt,
  ratioToInt,
  sanitizeIntegerDraft,
  stepInteger,
} from '@/components/ui/TypographyControls'
import { DEFAULT_APP_PREFERENCES, TYPOGRAPHY_LIMITS } from '@/theme/appearance'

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

  it('drives Font Size, Line Height, Paragraph Spacing, and Margins from one shared field config', () => {
    expect(FONT_FIELD_LABEL).toBe('Font')
    expect(NUMERIC_TYPOGRAPHY_FIELDS.map((f) => f.key)).toEqual([
      'fontSizePx',
      'lineHeight',
      'paragraphSpacingEm',
      'marginTopPx',
      'marginBottomPx',
      'marginHorizontalPx',
    ])

    expect(DEFAULT_APP_PREFERENCES.paragraphSpacingEm).toBe(0.85)
    expect(DEFAULT_APP_PREFERENCES.marginTopPx).toBe(44)
    expect(DEFAULT_APP_PREFERENCES.marginBottomPx).toBe(44)
    expect(DEFAULT_APP_PREFERENCES.marginHorizontalPx).toBe(44)

    expect(paragraphSpacingToInt(0.85)).toBe(85)
    expect(intToParagraphSpacing(85)).toBe(0.85)
    expect(intToParagraphSpacing(250)).toBe(2.0)
    expect(intToParagraphSpacing(-20)).toBe(0)
    expect(ratioToInt(1.25, 0, 200)).toBe(125)
    expect(intToRatio(125, 0, 200)).toBe(1.25)

    expect(
      stepInteger(
        44,
        TYPOGRAPHY_LIMITS.marginTopPx.step,
        TYPOGRAPHY_LIMITS.marginTopPx.min,
        TYPOGRAPHY_LIMITS.marginTopPx.max
      )
    ).toBe(48)
    expect(
      clampInteger(
        999,
        TYPOGRAPHY_LIMITS.marginHorizontalPx.min,
        TYPOGRAPHY_LIMITS.marginHorizontalPx.max
      )
    ).toBe(240)
    expect(
      clampInteger(
        -12,
        TYPOGRAPHY_LIMITS.marginBottomPx.min,
        TYPOGRAPHY_LIMITS.marginBottomPx.max
      )
    ).toBe(0)
  })
})
