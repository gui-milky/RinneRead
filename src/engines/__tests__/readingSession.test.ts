import { describe, expect, it } from 'vitest'
import {
  DEFAULT_APP_PREFERENCES,
  hasBookAppearanceOverrides,
  resolveBookAppearance,
  resolveWritingMode,
} from '@/engines/bookAppearance'
import { createReadingSessionTracker } from '@/engines/readingSessionTracker'
import type { Book } from '@/types/models'

function makeBook(overrides: Partial<Book> = {}): Book {
  return {
    bookHash: 'book-1',
    title: '春の古書店',
    author: '栞ライブラリ',
    coverDataUrl: null,
    filePath: 'book.epub',
    originalDir: 'rtl',
    forceLtr: false,
    furiganaMode: 'show',
    autoFurigana: false,
    lastCfi: null,
    progress: 0,
    lastChapter: null,
    theme: null,
    fontFamily: null,
    fontSizePx: null,
    lineHeight: null,
    paragraphSpacingEm: null,
    marginTopPx: null,
    marginBottomPx: null,
    marginHorizontalPx: null,
    flow: null,
    readingTimeMs: 0,
    addedAt: 0,
    updatedAt: 0,
    ...overrides,
  }
}

describe('bookAppearance resolution', () => {
  it('inherits global defaults when per-book appearance fields are null', () => {
    const book = makeBook({ forceLtr: true, furiganaMode: 'hover', autoFurigana: true })
    const resolved = resolveBookAppearance(book, {
      ...DEFAULT_APP_PREFERENCES,
      theme: 'dark',
      fontSizePx: 24,
      lineHeight: 2.3,
      paragraphSpacingEm: 1.2,
      marginTopPx: 20,
      marginBottomPx: 64,
      marginHorizontalPx: 88,
      flow: 'scrolled',
    })

    expect(hasBookAppearanceOverrides(book)).toBe(false)
    expect(resolved).toEqual({
      theme: 'dark',
      writingMode: 'horizontal',
      forceLtr: true,
      forceVertical: false,
      furiganaMode: 'hover',
      autoFurigana: true,
      fontFamily: DEFAULT_APP_PREFERENCES.fontFamily,
      fontSizePx: 24,
      lineHeight: 2.3,
      paragraphSpacingEm: 1.2,
      marginTopPx: 20,
      marginBottomPx: 64,
      marginHorizontalPx: 88,
      flow: 'scrolled',
    })
  })

  it('resolves writing mode from explicit user choice, legacy forceLtr, or book originalDir', () => {
    expect(resolveWritingMode(makeBook({ originalDir: 'rtl', forceLtr: false }))).toBe('vertical')
    expect(resolveWritingMode(makeBook({ originalDir: 'ltr', forceLtr: false }))).toBe('horizontal')
    expect(resolveWritingMode(makeBook({ originalDir: 'rtl', forceLtr: true }))).toBe('horizontal')

    const forcedVertical = resolveBookAppearance(
      makeBook({ originalDir: 'ltr', writingMode: 'vertical', forceLtr: false }),
      DEFAULT_APP_PREFERENCES
    )
    expect(forcedVertical.writingMode).toBe('vertical')
    expect(forcedVertical.forceVertical).toBe(true)
    expect(forcedVertical.forceLtr).toBe(false)

    const forcedHorizontal = resolveBookAppearance(
      makeBook({ originalDir: 'rtl', writingMode: 'horizontal', forceLtr: false }),
      DEFAULT_APP_PREFERENCES
    )
    expect(forcedHorizontal.writingMode).toBe('horizontal')
    expect(forcedHorizontal.forceLtr).toBe(true)
    expect(forcedHorizontal.forceVertical).toBe(false)
  })

  it('prefers per-book appearance overrides over global defaults', () => {
    const book = makeBook({
      theme: 'paper',
      fontFamily: '"Noto Serif JP", serif',
      fontSizePx: 26,
      lineHeight: 2.5,
      paragraphSpacingEm: 1.4,
      marginTopPx: 16,
      marginBottomPx: 80,
      marginHorizontalPx: 120,
      flow: 'paginated',
    })

    expect(hasBookAppearanceOverrides(book)).toBe(true)
    expect(hasBookAppearanceOverrides(makeBook({ theme: 'paper' }))).toBe(false)
    expect(hasBookAppearanceOverrides(makeBook({ marginHorizontalPx: 64 }))).toBe(true)
    expect(hasBookAppearanceOverrides(makeBook({ paragraphSpacingEm: 0.4 }))).toBe(true)
    const resolved = resolveBookAppearance(book, {
      ...DEFAULT_APP_PREFERENCES,
      theme: 'dark',
      fontSizePx: 18,
      paragraphSpacingEm: 0.85,
      marginTopPx: 44,
      marginBottomPx: 44,
      marginHorizontalPx: 44,
      flow: 'scrolled',
    })

    expect(resolved.theme).toBe('paper')
    expect(resolved.fontFamily).toBe('"Noto Serif JP", serif')
    expect(resolved.fontSizePx).toBe(26)
    expect(resolved.lineHeight).toBe(2.5)
    expect(resolved.paragraphSpacingEm).toBe(1.4)
    expect(resolved.marginTopPx).toBe(16)
    expect(resolved.marginBottomPx).toBe(80)
    expect(resolved.marginHorizontalPx).toBe(120)
    expect(resolved.flow).toBe('paginated')
  })
})

describe('createReadingSessionTracker', () => {
  it('ignores initial restore and appearance reflow relocations', () => {
    let now = 1000
    const tracker = createReadingSessionTracker({
      saveThresholdMs: 2000,
      reflowGuardMs: 400,
      now: () => now,
    })

    tracker.beginRestore('epubcfi(/6/4!/4/2)')
    tracker.onRelocate({ cfi: 'epubcfi(/6/4!/4/2)', progress: 0.1, chapterTitle: 'Ch 1' })
    tracker.onRelocate({ cfi: 'epubcfi(/6/4!/4/99)', progress: 0.2, chapterTitle: 'Ch 1' })
    tracker.finishRestore('epubcfi(/6/4!/4/2)')

    now += 3000
    expect(tracker.tick()).toBeNull()

    // Appearance reflow within 400ms is ignored
    tracker.markAppearanceReflow()
    now += 150
    tracker.onRelocate({ cfi: 'epubcfi(/6/4!/4/3)', progress: 0.12, chapterTitle: 'Ch 1' })
    now += 3000
    expect(tracker.tick()).toBeNull()
  })

  it('does not commit peeks shorter than 2s and commits cumulatively across turns at 2000ms', () => {
    let now = 1000
    const tracker = createReadingSessionTracker({
      saveThresholdMs: 2000,
      now: () => now,
    })

    tracker.beginRestore('cfi-1')
    tracker.finishRestore('cfi-1')

    // Peek at cfi-2 for 1200ms and flush (< 2000ms -> not committed)
    tracker.onRelocate({ cfi: 'cfi-2', progress: 0.2, chapterTitle: 'Ch 1' })
    now += 1200
    expect(tracker.flush()).toBeNull()
    expect(tracker.getLiveCfi()).toBe('cfi-2')

    // Turn to cfi-3 and read for another 900ms (1200 + 900 = 2100ms >= 2000ms -> commits cfi-3)
    tracker.onRelocate({ cfi: 'cfi-3', progress: 0.3, chapterTitle: 'Ch 2' })
    now += 900
    const commit = tracker.tick()
    expect(commit).toEqual({
      lastCfi: 'cfi-3',
      progress: 0.3,
      lastChapter: 'Ch 2',
      readingTimeDeltaMs: 2100,
    })
    expect(tracker.getCumulativeDwellMs()).toBe(0)
  })

  it('pauses dwell accumulation when hidden and cancels pending state when returning to saved page', () => {
    let now = 5000
    const tracker = createReadingSessionTracker({
      saveThresholdMs: 2000,
      now: () => now,
    })

    tracker.beginRestore('cfi-1')
    tracker.finishRestore('cfi-1')

    tracker.onRelocate({ cfi: 'cfi-2', progress: 0.25, chapterTitle: null })
    now += 1000
    tracker.setVisible(false)
    now += 10000 // Hidden for 10s -> must NOT count
    expect(tracker.tick()).toBeNull()
    expect(tracker.getCumulativeDwellMs()).toBe(1000)

    tracker.setVisible(true)
    now += 500
    expect(tracker.tick()).toBeNull()
    expect(tracker.getCumulativeDwellMs()).toBe(1500)

    // Bounce back to already-saved cfi-1 cancels pending dwell
    tracker.onRelocate({ cfi: 'cfi-1', progress: 0.1, chapterTitle: null })
    now += 5000
    expect(tracker.tick()).toBeNull()
    expect(tracker.getCumulativeDwellMs()).toBe(0)
  })
})
