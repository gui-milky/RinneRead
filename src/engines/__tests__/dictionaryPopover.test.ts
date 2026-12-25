import { describe, expect, it } from 'vitest'
import {
  findContextMatchRange,
  findMatchingVocabForGroup,
  groupDictEntries,
  isPartialSelectionMatch,
  parseCrossReferenceDefinition,
  resolveContextSurface,
  resolveVocabSaveTarget,
} from '@/engines/dictionaryGrouping'
import {
  ANCHOR_GAP,
  TOOLBAR_GAP,
  computeDictionaryLayout,
  computeDictionaryTypography,
  type Rect,
} from '@/engines/popoverPosition'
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
      contextSentence: '',
      contextSurface: '',
      bookHash: null,
      bookTitle: null,
      chapterTitle: null,
      cfiRange: null,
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

  it('saves resolved redirect variant under the author spelling with canonical reading, glosses, and linked kanji form', () => {
    const entries = [
      makeEntry({
        expression: 'よじ登る',
        reading: 'よじのぼる',
        rules: 'v5',
        definitions: ['to climb up', 'to clamber up'],
        tags: ['v5r', 'vt'],
        matchedSurface: 'よじ上って',
        matchedTerm: 'よじ上る',
        deinflectionReasons: ['-te'],
      }),
    ]
    const [group] = groupDictEntries(entries)
    const lookup: DictLookupResult = {
      query: 'よじ上って',
      matchedLength: 5,
      entries,
      globalVocab: null,
    }

    const target = resolveVocabSaveTarget({ lookup, activeGroup: group, existingVocab: null })
    expect(target).toEqual({
      lemma: 'よじ上る',
      reading: 'よじのぼる',
      surfaceForms: ['よじ登る'],
      glossSummary: 'to climb up; to clamber up',
    })
  })
})

describe('parseCrossReferenceDefinition', () => {
  it('parses arrow cross-references with optional readings or notes', () => {
    expect(parseCrossReferenceDefinition('⟶ よじ登る')).toEqual({
      target: 'よじ登る',
      label: '⟶ よじ登る',
    })
    expect(parseCrossReferenceDefinition('⟶ 鍼医 （ はりい ）')).toEqual({
      target: '鍼医',
      label: '⟶ 鍼医 （ はりい ）',
    })
    expect(parseCrossReferenceDefinition('→ よじ登る')).toEqual({
      target: 'よじ登る',
      label: '→ よじ登る',
    })
    expect(parseCrossReferenceDefinition('→ 行く (ゆく)')).toEqual({
      target: '行く',
      label: '→ 行く (ゆく)',
    })
    expect(parseCrossReferenceDefinition('→ 攀じ登る【よじのぼる】')).toEqual({
      target: '攀じ登る',
      label: '→ 攀じ登る【よじのぼる】',
    })
    expect(parseCrossReferenceDefinition('to climb up')).toBeNull()
    expect(parseCrossReferenceDefinition('→   ')).toBeNull()
  })
})

describe('findContextMatchRange', () => {
  it('prioritizes exact inflected contextSurface over lemma and surfaceForms', () => {
    const sentence = '彼女は静かにうなずいた。'
    expect(findContextMatchRange(sentence, ['うなずいた', 'うなずく', '頷く'])).toEqual({
      start: 6,
      end: 11,
    })
  })

  it('falls back to lemma and longest matching surfaceForm, returning null when absent', () => {
    const sentence = '彼女は頷いて笑った。'
    expect(findContextMatchRange(sentence, ['', 'うなずく', '頷いて', '頷'])).toEqual({
      start: 3,
      end: 6,
    })
    expect(findContextMatchRange(sentence, ['うなずく', '頷く'])).toBeNull()
    expect(findContextMatchRange('', ['うなずく'])).toBeNull()
  })
})

describe('resolveContextSurface', () => {
  const sampleGroup = groupDictEntries([
    {
      id: 1,
      dictionaryTitle: 'JMdict (English)',
      expression: '木漏れ日',
      reading: 'こもれび',
      rules: 'n',
      score: 900,
      definitions: ['sunlight filtering through leaves'],
      tags: ['n'],
      matchedSurface: '木漏れ日',
      matchedTerm: '木漏れ日',
      deinflectionReasons: [],
    },
  ])[0]

  it('uses matchedSurface for dictionary matches so Shift+Hover slices do not leak into contextSurface', () => {
    expect(
      resolveContextSurface({
        activeGroup: sampleGroup,
        preferRawSelection: false,
        lookupContext: {
          sentence: '木漏れ日が柔らかく差していた。',
          surface: '木漏れ日が柔らかく',
          bookHash: 'b1',
          bookTitle: '春の古書店',
          chapterTitle: '第一章',
          cfiRange: 'epubcfi(/6/4!/4/2)',
        },
        rawQuery: '木漏れ日が柔らかく',
      })
    ).toBe('木漏れ日')
  })

  it('uses raw lookup surface when saving an explicit raw selection or unlisted word', () => {
    expect(
      resolveContextSurface({
        activeGroup: sampleGroup,
        preferRawSelection: true,
        lookupContext: {
          sentence: '小鳥遊さんが笑った。',
          surface: '小鳥遊',
          bookHash: 'b1',
          bookTitle: '春の古書店',
          chapterTitle: '第一章',
          cfiRange: 'epubcfi(/6/4!/4/2)',
        },
        rawQuery: '小鳥遊',
      })
    ).toBe('小鳥遊')

    expect(
      resolveContextSurface({
        activeGroup: null,
        preferRawSelection: false,
        lookupContext: null,
        rawQuery: '魔導書',
      })
    ).toBe('魔導書')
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
    expect(layout.popover.bottom).toBeUndefined()
    expect(layout.popover.top - anchorRect.bottom).toBe(ANCHOR_GAP)
    expect(layout.toolbar.placement).toBe('top')
    expect(anchorRect.top - (layout.toolbar.top + 40)).toBe(TOOLBAR_GAP)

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
    const anchorRect: Rect = { top: 570, left: 320, bottom: 598, right: 400 }
    const layout = computeDictionaryLayout({
      anchorRect,
      canvasSize,
      isVertical: false,
      showToolbar: true,
    })

    expect(layout.popover.placement).toBe('top')
    expect(layout.popover.bottom).toBe(canvasSize.height - (anchorRect.top - ANCHOR_GAP))
    expect(layout.toolbar.placement).toBe('bottom')
    expect(layout.toolbar.top - anchorRect.bottom).toBe(TOOLBAR_GAP)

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
    expect(toolbarRect.bottom).toBeLessThanOrEqual(canvasSize.height - 12)
  })

  it('stacks both toolbar and top-placed popover above the word when the word touches the very bottom edge', () => {
    const anchorRect: Rect = { top: 650, left: 320, bottom: 678, right: 400 }
    const layout = computeDictionaryLayout({
      anchorRect,
      canvasSize,
      isVertical: false,
      showToolbar: true,
    })

    expect(layout.popover.placement).toBe('top')
    expect(layout.toolbar.placement).toBe('top')
    expect(anchorRect.top - (layout.toolbar.top + 40)).toBe(TOOLBAR_GAP)
    expect(layout.popover.bottom).toBe(canvasSize.height - (layout.toolbar.top - ANCHOR_GAP))
    expect(layout.popover.top).toBeGreaterThanOrEqual(12)
  })

  it('places dictionary to the left of vertical text in the middle, flips right near the left edge, and mirrors toolbar inner-edge alignment', () => {
    const middleVerticalAnchor: Rect = { top: 180, left: 600, bottom: 270, right: 626 }
    const middleLayout = computeDictionaryLayout({
      anchorRect: middleVerticalAnchor,
      canvasSize,
      isVertical: true,
      showToolbar: true,
    })
    expect(middleLayout.popover.placement).toBe('left')
    expect(middleLayout.popover.bottom).toBeUndefined()
    expect(middleLayout.popover.left + middleLayout.popover.width).toBeLessThanOrEqual(
      middleVerticalAnchor.left
    )
    expect(middleLayout.toolbar.placement).toBe('top')
    expect(middleLayout.toolbar.right).toBe(
      canvasSize.width - (middleLayout.popover.left + middleLayout.popover.width)
    )
    expect(middleLayout.toolbar.left + 340).toBe(
      middleLayout.popover.left + middleLayout.popover.width
    )
    expect(middleLayout.toolbar.top + 40).toBeLessThanOrEqual(middleLayout.popover.top)

    const leftEdgeAnchor: Rect = { top: 180, left: 60, bottom: 270, right: 86 }
    const edgeLayout = computeDictionaryLayout({
      anchorRect: leftEdgeAnchor,
      canvasSize,
      isVertical: true,
      showToolbar: true,
    })
    expect(edgeLayout.popover.placement).toBe('right')
    expect(edgeLayout.popover.bottom).toBeUndefined()
    expect(edgeLayout.popover.left).toBeGreaterThanOrEqual(leftEdgeAnchor.right)
    expect(edgeLayout.toolbar.placement).toBe('top')
    expect(edgeLayout.toolbar.right).toBeUndefined()
    expect(edgeLayout.toolbar.left).toBe(edgeLayout.popover.left)
    expect(edgeLayout.toolbar.top + 40).toBeLessThanOrEqual(edgeLayout.popover.top)

    // Narrow canvas: right-anchored toolbar clamps so its left edge never clips past EDGE_PAD (12px)
    const narrowLayout = computeDictionaryLayout({
      anchorRect: { top: 180, left: 260, bottom: 270, right: 286 },
      canvasSize: { width: 360, height: 640 },
      toolbarSize: { width: 290, height: 38 },
      isVertical: true,
      showToolbar: true,
    })
    expect(narrowLayout.popover.placement).toBe('left')
    expect(narrowLayout.toolbar.left).toBe(12)
    expect(narrowLayout.toolbar.right).toBe(360 - 12 - 290)
  })
})

describe('computeDictionaryTypography', () => {
  it('scales definitions, metadata, and popover dimensions proportionally from Reader font size with clamped bounds', () => {
    const atDefault = computeDictionaryTypography(20)
    expect(atDefault.definitionPx).toBe(15)
    expect(atDefault.headwordPx).toBe(20)
    expect(atDefault.readingPx).toBe(14)
    expect(atDefault.metaPx).toBe(12)
    expect(atDefault.badgePx).toBe(11)
    expect(atDefault.popoverWidth).toBe(400)
    expect(atDefault.popoverHeight).toBe(360)

    const atSmall = computeDictionaryTypography(15)
    expect(atSmall.definitionPx).toBe(14)
    expect(atSmall.headwordPx).toBe(19)
    expect(atSmall.popoverWidth).toBe(380)
    expect(atSmall.popoverHeight).toBe(340)

    const atMedium = computeDictionaryTypography(24)
    expect(atMedium.definitionPx).toBe(18)
    expect(atMedium.headwordPx).toBe(24)
    expect(atMedium.readingPx).toBe(17)
    expect(atMedium.popoverWidth).toBe(440)
    expect(atMedium.popoverHeight).toBe(420)

    const atMax = computeDictionaryTypography(30)
    expect(atMax.definitionPx).toBe(20)
    expect(atMax.headwordPx).toBe(26)
    expect(atMax.readingPx).toBe(18)
    expect(atMax.metaPx).toBe(14)
    expect(atMax.badgePx).toBe(13)
    expect(atMax.popoverWidth).toBe(440)
    expect(atMax.popoverHeight).toBe(420)
  })

  it('falls back cleanly to default metrics for non-finite inputs', () => {
    expect(computeDictionaryTypography(Number.NaN)).toEqual(computeDictionaryTypography(20))
  })
})
