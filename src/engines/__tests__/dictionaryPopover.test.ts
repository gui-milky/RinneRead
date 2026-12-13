import { describe, expect, it } from 'vitest'
import { groupDictEntries } from '@/engines/dictionaryGrouping'
import { computeDictionaryLayout, type Rect } from '@/engines/popoverPosition'
import type { DictEntry } from '@/types/models'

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
        deinflectionReasons: [],
      },
    ]

    const grouped = groupDictEntries(entries)
    expect(grouped).toHaveLength(2)
    expect(grouped.map((g) => g.expression)).toEqual(['花', '鼻'])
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
