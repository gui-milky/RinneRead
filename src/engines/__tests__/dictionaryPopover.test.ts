import { describe, expect, it } from 'vitest'
import {
  findMatchingVocabForGroup,
  groupDictEntries,
  isPartialSelectionMatch,
  resolveVocabSaveTarget,
} from '@/engines/dictionaryGrouping'
import { computeDictionaryLayout, type Rect } from '@/engines/popoverPosition'
import type { DictEntry, DictLookupResult, GlobalVocab } from '@/types/models'

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

describe('groupDictEntries', () => {
  it('merges entries with the same expression and reading and deduplicates glosses', () => {
    const entries: DictEntry[] = [
      {
        id: 1,
        dictionaryTitle: 'JMdict (English)',
        expression: '古書店',
        reading: 'こしょてん',
        rules: 'n',
        score: 900,
        definitions: ['secondhand bookstore', 'used bookshop'],
        tags: ['n'],
        matchedSurface: '古書店',
        matchedTerm: '古書店',
        deinflectionReasons: [],
      },
      {
        id: 2,
        dictionaryTitle: 'JMdict (English)',
        expression: '古書店',
        reading: 'こしょてん',
        rules: 'n',
        score: 810,
        definitions: ['Secondhand Bookstore ', 'antiquarian bookshop'],
        tags: ['n', 'noun'],
        matchedSurface: '古書店',
        matchedTerm: '古書店',
        deinflectionReasons: [],
      },
    ]

    const grouped = groupDictEntries(entries)
    expect(grouped).toHaveLength(1)
    expect(grouped[0].expression).toBe('古書店')
    expect(grouped[0].reading).toBe('こしょてん')
    expect(grouped[0].definitions).toEqual([
      'secondhand bookstore',
      'used bookshop',
      'antiquarian bookshop',
    ])
    expect(grouped[0].tags).toEqual(['n', 'noun'])
    expect(grouped[0].dictionaries).toEqual(['JMdict (English)'])
  })

  it('keeps distinct homophones as separate switchable groups in priority order', () => {
    const entries: DictEntry[] = [
      {
        id: 1,
        dictionaryTitle: 'JMdict (English)',
        expression: '花',
        reading: 'はな',
        rules: 'n',
        score: 950,
        definitions: ['flower'],
        tags: ['n'],
        matchedSurface: 'はな',
        matchedTerm: 'はな',
        deinflectionReasons: [],
      },
      {
        id: 2,
        dictionaryTitle: 'JMdict (English)',
        expression: '鼻',
        reading: 'はな',
        rules: 'n',
        score: 900,
        definitions: ['nose'],
        tags: ['n'],
        matchedSurface: 'はな',
        matchedTerm: 'はな',
        deinflectionReasons: [],
      },
    ]

    const grouped = groupDictEntries(entries)
    expect(grouped).toHaveLength(2)
    expect(grouped.map((g) => g.expression)).toEqual(['花', '鼻'])
  })
})

describe('resolveVocabSaveTarget (Option A: page-script-first)', () => {
  const makeEntry = (overrides: Partial<DictEntry>): DictEntry => ({
    id: 1,
    dictionaryTitle: 'JMdict (English)',
    expression: '頷く',
    reading: 'うなずく',
    rules: 'v5',
    score: 900,
    definitions: ['to nod', 'to bow one\'s head in assent'],
    tags: ['v5k'],
    matchedSurface: 'うなずいた',
    matchedTerm: 'うなずく',
    deinflectionReasons: ['past'],
    ...overrides,
  })

  it('saves page-script Hiragana lemma and links JMdict Kanji expression in surfaceForms', () => {
    const entries = [makeEntry({})]
    const [group] = groupDictEntries(entries)
    const lookup: DictLookupResult = {
      query: 'うなずいた',
      matchedLength: 5,
      entries,
      globalVocab: null,
    }

    const target = resolveVocabSaveTarget({ lookup, activeGroup: group, existingVocab: null })
    expect(target).toEqual({
      lemma: 'うなずく',
      reading: 'うなずく',
      surfaceForms: ['頷く'],
      glossSummary: "to nod; to bow one's head in assent",
    })
  })

  it('preserves Katakana page spelling and links both Kanji and Hiragana in surfaceForms', () => {
    const entries = [
      makeEntry({
        expression: '兎',
        reading: 'うさぎ',
        rules: 'n',
        definitions: ['rabbit'],
        matchedSurface: 'ウサギ',
        matchedTerm: 'うさぎ',
        deinflectionReasons: [],
      }),
    ]
    const [group] = groupDictEntries(entries)
    const lookup: DictLookupResult = {
      query: 'ウサギ',
      matchedLength: 3,
      entries,
      globalVocab: null,
    }

    const target = resolveVocabSaveTarget({ lookup, activeGroup: group, existingVocab: null })
    expect(target).toEqual({
      lemma: 'ウサギ',
      reading: 'うさぎ',
      surfaceForms: ['兎', 'うさぎ'],
      glossSummary: 'rabbit',
    })
  })

  it('allows saving raw selected text on partial dictionary matches or when dictionary has no entry', () => {
    const partialEntries = [
      makeEntry({
        expression: '小鳥',
        reading: 'ことり',
        definitions: ['small bird'],
        matchedSurface: '小鳥',
        matchedTerm: '小鳥',
        deinflectionReasons: [],
      }),
    ]
    const [group] = groupDictEntries(partialEntries)
    const partialLookup: DictLookupResult = {
      query: '小鳥遊',
      matchedLength: 2,
      entries: partialEntries,
      globalVocab: null,
    }

    expect(isPartialSelectionMatch(partialLookup, true)).toBe(true)
    expect(isPartialSelectionMatch(partialLookup, false)).toBe(false)

    const rawTarget = resolveVocabSaveTarget({
      lookup: partialLookup,
      activeGroup: group,
      existingVocab: null,
      preferRawSelection: true,
    })
    expect(rawTarget).toEqual({
      lemma: '小鳥遊',
      reading: '小鳥遊',
      surfaceForms: [],
      glossSummary: '',
    })

    const unlistedLookup: DictLookupResult = {
      query: '魔導書',
      matchedLength: 0,
      entries: [],
      globalVocab: null,
    }
    const unlistedTarget = resolveVocabSaveTarget({
      lookup: unlistedLookup,
      activeGroup: null,
      existingVocab: null,
    })
    expect(unlistedTarget).toEqual({
      lemma: '魔導書',
      reading: '魔導書',
      surfaceForms: [],
      glossSummary: '',
    })
  })

  it('reuses existing saved entry across Hiragana/Kanji variants without duplicating', () => {
    const existing: GlobalVocab = {
      id: 'v-1',
      lemma: 'うなずく',
      reading: 'うなずく',
      status: 'learning',
      customNote: 'nod',
      glossSummary: 'to nod',
      surfaceForms: ['頷く'],
      encounterCount: 1,
      createdAt: 1,
      updatedAt: 1,
    }
    const kanjiEntries = [
      makeEntry({
        matchedSurface: '頷いた',
        matchedTerm: '頷く',
      }),
    ]
    const [kanjiGroup] = groupDictEntries(kanjiEntries)
    expect(findMatchingVocabForGroup([existing], kanjiGroup)?.id).toBe('v-1')

    const target = resolveVocabSaveTarget({
      lookup: { query: '頷いた', matchedLength: 3, entries: kanjiEntries, globalVocab: existing },
      activeGroup: kanjiGroup,
      existingVocab: existing,
    })
    expect(target?.lemma).toBe('うなずく')
    expect(target?.surfaceForms).toEqual(['頷く'])
  })
})

describe('computeDictionaryLayout', () => {
  const canvasSize = { width: 1000, height: 700 }

  it('places toolbar above and dictionary below in horizontal mode without overlapping the word', () => {
    const anchorRect: Rect = { top: 200, left: 300, bottom: 228, right: 380 }
    const layout = computeDictionaryLayout({
      anchorRect,
      canvasSize,
      isVertical: false,
      showToolbar: true,
    })

    expect(layout.popover.placement).toBe('bottom')
    expect(layout.toolbar.placement).toBe('top')

    const popoverRect: Rect = {
      top: layout.popover.top,
      left: layout.popover.left,
      bottom: layout.popover.top + layout.popover.maxHeight,
      right: layout.popover.left + layout.popover.width,
    }
    const toolbarRect: Rect = {
      top: layout.toolbar.top,
      left: layout.toolbar.left,
      bottom: layout.toolbar.top + 40,
      right: layout.toolbar.left + 340,
    }

    expect(rectsOverlap(popoverRect, anchorRect)).toBe(false)
    expect(rectsOverlap(toolbarRect, anchorRect)).toBe(false)
    expect(popoverRect.bottom).toBeLessThanOrEqual(canvasSize.height - 12)
  })

  it('flips dictionary above and toolbar below near the bottom edge in horizontal mode', () => {
    const anchorRect: Rect = { top: 610, left: 320, bottom: 638, right: 400 }
    const layout = computeDictionaryLayout({
      anchorRect,
      canvasSize,
      isVertical: false,
      showToolbar: true,
    })

    expect(layout.popover.placement).toBe('top')
    expect(layout.toolbar.placement).toBe('bottom')

    const popoverRect: Rect = {
      top: layout.popover.top,
      left: layout.popover.left,
      bottom: layout.popover.top + layout.popover.maxHeight,
      right: layout.popover.left + layout.popover.width,
    }
    const toolbarRect: Rect = {
      top: layout.toolbar.top,
      left: layout.toolbar.left,
      bottom: layout.toolbar.top + 40,
      right: layout.toolbar.left + 340,
    }

    expect(rectsOverlap(popoverRect, anchorRect)).toBe(false)
    expect(rectsOverlap(toolbarRect, anchorRect)).toBe(false)
    expect(popoverRect.top).toBeGreaterThanOrEqual(12)
  })

  it('places dictionary to the left of vertical text in the middle, flips right near the left edge, and aligns toolbar over dictionary', () => {
    const middleVerticalAnchor: Rect = { top: 180, left: 600, bottom: 270, right: 626 }
    const middleLayout = computeDictionaryLayout({
      anchorRect: middleVerticalAnchor,
      canvasSize,
      isVertical: true,
      showToolbar: true,
    })
    expect(middleLayout.popover.placement).toBe('left')
    expect(middleLayout.popover.left + middleLayout.popover.width).toBeLessThanOrEqual(
      middleVerticalAnchor.left
    )
    expect(middleLayout.toolbar.placement).toBe('top')
    expect(middleLayout.toolbar.left).toBe(middleLayout.popover.left)
    expect(middleLayout.toolbar.top + 40).toBeLessThanOrEqual(middleLayout.popover.top)

    const leftEdgeAnchor: Rect = { top: 180, left: 60, bottom: 270, right: 86 }
    const edgeLayout = computeDictionaryLayout({
      anchorRect: leftEdgeAnchor,
      canvasSize,
      isVertical: true,
      showToolbar: true,
    })
    expect(edgeLayout.popover.placement).toBe('right')
    expect(edgeLayout.popover.left).toBeGreaterThanOrEqual(leftEdgeAnchor.right)
    expect(edgeLayout.toolbar.placement).toBe('top')
    expect(edgeLayout.toolbar.left).toBe(edgeLayout.popover.left)
    expect(edgeLayout.toolbar.top + 40).toBeLessThanOrEqual(edgeLayout.popover.top)
  })
})
