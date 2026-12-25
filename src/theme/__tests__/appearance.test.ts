import { describe, expect, it } from 'vitest'
import {
  ACCENT_COLOR_ORDER,
  ACCENT_OPTIONS,
  APPEARANCE_STYLE_ID,
  DEFAULT_APP_PREFERENCES,
  LAYOUT_TOKENS,
  NOTE_COLORS,
  NOTE_COLOR_ORDER,
  OVERLAYER_HIGHLIGHT_OPACITY,
  READING_FONTS,
  THEMES,
  THEME_LIST,
  UI_FONTS,
  VOCAB_STATUS_ORDER,
  VOCAB_STATUS_STYLES,
  buildAppearanceCss,
  injectAppearanceStylesheet,
  normalizeReadingFontFamily,
} from '@/theme/appearance'

describe('Unified Appearance Source of Truth', () => {
  it('aligns DEFAULT_APP_PREFERENCES.fontFamily with READING_FONTS[0] and normalizes legacy stacks', () => {
    expect(DEFAULT_APP_PREFERENCES.fontFamily).toBe(READING_FONTS[0].value)
    expect(READING_FONTS.some((f) => f.value === DEFAULT_APP_PREFERENCES.fontFamily)).toBe(true)
    expect(normalizeReadingFontFamily('"Shippori Mincho", "Yu Mincho", serif')).toBe(
      READING_FONTS[0].value
    )
    expect(normalizeReadingFontFamily(READING_FONTS[1].value)).toBe(READING_FONTS[1].value)
    const bizGothic = READING_FONTS.find((f) => f.id === 'biz-udpgothic')
    expect(bizGothic).toBeDefined()
    expect(bizGothic!.value).toContain('"BIZ UDPGothic"')
    expect(bizGothic!.value.endsWith('sans-serif')).toBe(true)
    expect(normalizeReadingFontFamily(bizGothic!.value)).toBe(bizGothic!.value)
  })

  it('unifies UI and EPUB reader canvas/ink tokens across every theme', () => {
    expect(THEME_LIST.map((t) => t.id)).toEqual(['sepia', 'paper', 'dark'])
    for (const theme of THEME_LIST) {
      expect(theme.reader.bg).toBe(theme.ui.canvas)
      expect(theme.reader.text).toBe(theme.ui.inkPrimary)
      expect(theme.reader.muted).toBe(theme.ui.inkSecondary)
      expect(theme.reader.rubyColor).toBe(theme.ui.inkSecondary)
    }
  })

  it('generates :root, data-theme, and data-accent CSS blocks with layout tokens and fonts', () => {
    const css = buildAppearanceCss()
    expect(css).toContain(':root {')
    expect(css).toContain(':root[data-theme="paper"] {')
    expect(css).toContain(':root[data-theme="dark"] {')
    expect(css).toContain(`--rinneread-font-ui: ${UI_FONTS.sans};`)
    expect(css).toContain(`--rinneread-font-title: ${UI_FONTS.title};`)
    expect(css).toContain(`--bg-canvas: ${THEMES.sepia.ui.canvas};`)
    expect(css).toContain(`--bg-canvas: ${THEMES.dark.ui.canvas};`)
    expect(css).toContain(`--ink-primary: ${THEMES.paper.ui.inkPrimary};`)
    expect(css).toContain(`--pad-card: ${LAYOUT_TOKENS.padCard};`)
    expect(css).toContain(`--pad-panel: ${LAYOUT_TOKENS.padPanel};`)
    expect(css).toContain(`--space-section: ${LAYOUT_TOKENS.spaceSection};`)
    expect(css).toContain(`--radius-control: ${LAYOUT_TOKENS.radiusControl};`)
    expect(css).toContain(`--overlayer-highlight-opacity: ${OVERLAYER_HIGHLIGHT_OPACITY};`)
    expect(css).toContain(`--overlayer-highlight-blend-mode: normal;`)
    expect(css).toContain(`--note-highlight-honey: ${THEMES.sepia.reader.noteHighlights.honey};`)
    expect(css).toContain(`--note-highlight-honey: ${THEMES.dark.reader.noteHighlights.honey};`)
    expect(css).toContain(`--vocab-underline-new: ${THEMES.sepia.reader.vocabHighlights.new.underlineColor};`)
    expect(css).toContain(`--vocab-underline-learning: ${THEMES.sepia.reader.vocabHighlights.learning.underlineColor};`)
    expect(css).toContain(`--vocab-underline-annotated: ${THEMES.sepia.reader.vocabHighlights.annotated.underlineColor};`)
    expect(css).toContain(`--vocab-underline-new: ${THEMES.dark.reader.vocabHighlights.new.underlineColor};`)
    expect(DEFAULT_APP_PREFERENCES.accentColor).toBe('sakura')
    for (const accent of ACCENT_COLOR_ORDER) {
      if (accent !== DEFAULT_APP_PREFERENCES.accentColor) {
        expect(css).toContain(`:root[data-accent="${accent}"] {`)
      }
      expect(ACCENT_OPTIONS.some((o) => o.id === accent)).toBe(true)
    }
  })

  it('injects and updates the runtime appearance stylesheet idempotently', () => {
    const doc = document.implementation.createHTMLDocument('appearance-test')
    const el1 = injectAppearanceStylesheet(doc)
    const el2 = injectAppearanceStylesheet(doc)
    expect(el1).toBe(el2)
    expect(el1.id).toBe(APPEARANCE_STYLE_ID)
    expect(doc.head.querySelectorAll(`#${APPEARANCE_STYLE_ID}`)).toHaveLength(1)
    expect(el1.textContent).toContain(`--bg-canvas: ${THEMES.sepia.ui.canvas};`)
  })

  it('provides theme-aware CSS variables for all note colors and vocab statuses', () => {
    for (const color of NOTE_COLOR_ORDER) {
      const token = NOTE_COLORS[color]
      expect(token.swatch).toBe(`var(--pastel-${color})`)
      expect(token.border).toBe(`var(--pastel-${color}-border)`)
      expect(token.badgeBg).toBe(`var(--pastel-${color}-soft)`)
      expect(token.badgeText).toBe(`var(--pastel-${color}-deep)`)
      expect(token.highlightFill).toMatch(/^rgba\(/)
    }

    for (const status of VOCAB_STATUS_ORDER) {
      const style = VOCAB_STATUS_STYLES[status]
      expect(style.id).toBe(status)
      expect(style.bg).toContain('var(--')
      expect(style.border).toContain('var(--')
      expect(style.text).toContain('var(--')
    }
  })
})

type Rgba = [number, number, number, number]

function parseColor(color: string): Rgba {
  if (color.startsWith('#')) {
    const hex = color.slice(1)
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
      1,
    ]
  }
  const match = color.match(/rgba?\(([^)]+)\)/)
  if (!match) throw new Error(`Unsupported color: ${color}`)
  const [r, g, b, a = 1] = match[1].split(',').map((v) => Number(v.trim()))
  return [r, g, b, a]
}

function compositeOver(fg: Rgba, bg: Rgba): Rgba {
  const a = fg[3]
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
    1,
  ]
}

function relativeLuminance([r, g, b]: Rgba): number {
  const toLinear = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}

function contrastRatio(fg: Rgba, bg: Rgba): number {
  const l1 = relativeLuminance(fg)
  const l2 = relativeLuminance(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

describe('WCAG 2.1 contrast guarantees', () => {
  it('maintains AAA body text, AA ruby, and AA+ selection/vocab contrast across all themes', () => {
    for (const theme of THEME_LIST) {
      const readerBg = parseColor(theme.reader.bg)
      const readerText = parseColor(theme.reader.text)
      const rubyText = parseColor(theme.reader.rubyColor)

      expect(contrastRatio(readerText, readerBg)).toBeGreaterThanOrEqual(7.0)
      expect(contrastRatio(rubyText, readerBg)).toBeGreaterThanOrEqual(4.5)

      const selBg = compositeOver(parseColor(theme.reader.selectionBg), readerBg)
      expect(contrastRatio(readerText, selBg)).toBeGreaterThanOrEqual(4.5)

      for (const color of NOTE_COLOR_ORDER) {
        const rawFill = parseColor(theme.reader.noteHighlights[color])
        const fill: Rgba = [
          rawFill[0],
          rawFill[1],
          rawFill[2],
          rawFill[3] * OVERLAYER_HIGHLIGHT_OPACITY,
        ]
        const hlBg = compositeOver(fill, readerBg)
        const hlInk = compositeOver(fill, readerText)
        expect(contrastRatio(hlInk, hlBg)).toBeGreaterThanOrEqual(4.5)
        const distFromBg = Math.hypot(
          hlBg[0] - readerBg[0],
          hlBg[1] - readerBg[1],
          hlBg[2] - readerBg[2]
        )
        const minDist = theme.colorScheme === 'dark' ? 55 : 30
        expect(distFromBg).toBeGreaterThanOrEqual(minDist)
      }

      for (const hl of Object.values(theme.reader.vocabHighlights)) {
        const underlineColor = parseColor(hl.underlineColor)
        expect(contrastRatio(underlineColor, readerBg)).toBeGreaterThanOrEqual(3.0)
      }
    }
  })

  it('maintains AA+ UI ink hierarchy and crisp (>= 6.0:1) pastel badge text across all themes', () => {
    for (const theme of THEME_LIST) {
      const surfaces = [
        parseColor(theme.ui.canvas),
        parseColor(theme.ui.surface),
        parseColor(theme.ui.elevated),
      ]
      const inks = [
        parseColor(theme.ui.inkPrimary),
        parseColor(theme.ui.inkSecondary),
        parseColor(theme.ui.inkTertiary),
      ]
      for (const surface of surfaces) {
        for (const ink of inks) {
          expect(contrastRatio(ink, surface)).toBeGreaterThanOrEqual(4.5)
        }
      }

      const elevated = parseColor(theme.ui.elevated)
      for (const color of NOTE_COLOR_ORDER) {
        const pastel = theme.pastels[color]
        const softBg = compositeOver(parseColor(pastel.soft), elevated)
        expect(contrastRatio(parseColor(pastel.deep), softBg)).toBeGreaterThanOrEqual(6.0)
      }
    }
  })
})
