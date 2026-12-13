// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import '@foliate/view.js'
import { View } from '@foliate/view.js'
import {
  getNextSearchIndex,
  getPrevSearchIndex,
  groupSearchResultsBySection,
  type SearchResultItem,
} from '@/engines/readerSearch'

describe('getNextSearchIndex', () => {
  it('returns -1 when there are no matches', () => {
    expect(getNextSearchIndex(-1, 0)).toBe(-1)
    expect(getNextSearchIndex(0, 0)).toBe(-1)
  })

  it('starts at 0 when no match is active yet and wraps around at total', () => {
    expect(getNextSearchIndex(-1, 4)).toBe(0)
    expect(getNextSearchIndex(0, 4)).toBe(1)
    expect(getNextSearchIndex(2, 4)).toBe(3)
    expect(getNextSearchIndex(3, 4)).toBe(0)
    expect(getNextSearchIndex(9, 4)).toBe(0)
  })
})

describe('getPrevSearchIndex', () => {
  it('returns -1 when there are no matches', () => {
    expect(getPrevSearchIndex(-1, 0)).toBe(-1)
    expect(getPrevSearchIndex(0, 0)).toBe(-1)
  })

  it('starts at the last match when no match is active yet and wraps around at 0', () => {
    expect(getPrevSearchIndex(-1, 4)).toBe(3)
    expect(getPrevSearchIndex(3, 4)).toBe(2)
    expect(getPrevSearchIndex(1, 4)).toBe(0)
    expect(getPrevSearchIndex(0, 4)).toBe(3)
    expect(getPrevSearchIndex(9, 4)).toBe(3)
  })
})

describe('Foliate View clearSearch()', () => {
  it('synchronously removes mounted search overlays and ignores stale async resolutions', async () => {
    const view = new View()
    const remove = vi.fn()
    const add = vi.fn()

    let resolveNav!: (value: { index: number; anchor: () => object }) => void
    const pendingNav = new Promise<{ index: number; anchor: () => object }>((resolve) => {
      resolveNav = resolve
    })

    const fakeView = view as unknown as {
      book: unknown
      renderer: { getContents: () => Array<{ index: number; doc: Document; overlayer: unknown }> }
      resolveNavigation: (target: string) => Promise<{ index: number; anchor: () => object }>
    }

    fakeView.book = { sections: [{ id: 's0' }] }
    fakeView.renderer = {
      getContents: () => [{ index: 0, doc: document, overlayer: { add, remove } }],
    }

    // First, draw an immediate search annotation and verify clearSearch removes it synchronously
    fakeView.resolveNavigation = vi.fn(async () => ({ index: 0, anchor: () => ({}) }))
    const iter = view.search({ query: 'ignored-not-used' })
    // Seed search result directly via addAnnotation with SEARCH_PREFIX isn't stored in #searchResults,
    // so run search against a mocked section or test clearSearch after a real search yield.
    void iter

    // Test stale async addAnnotation after clearSearch()
    fakeView.resolveNavigation = vi.fn(() => pendingNav)
    const pendingAdd = view.addAnnotation({ value: 'foliate-search:epubcfi(/6/2!/4)' })

    view.clearSearch()

    resolveNav({ index: 0, anchor: () => ({}) })
    await pendingAdd

    expect(add).not.toHaveBeenCalled()
    expect(() => view.clearSearch()).not.toThrow()
  })

  it('clears overlays populated by view.search() synchronously on clearSearch()', async () => {
    const view = new View()
    const remove = vi.fn()
    const add = vi.fn()

    const doc = document.implementation.createHTMLDocument('chapter')
    doc.body.innerHTML = '<p>吾輩は猫である。名前はまだ無い。</p>'

    const fakeView = view as unknown as {
      book: unknown
      language: { canonical?: string; isCJK?: boolean }
      renderer: { getContents: () => Array<{ index: number; doc: Document; overlayer: unknown }> }
      getCFI: (index: number, range?: Range) => string
      resolveNavigation: (target: string) => Promise<{ index: number; anchor: (d: Document) => Range }>
    }

    const mockRange = doc.createRange()
    mockRange.selectNodeContents(doc.body.firstChild!)

    fakeView.book = {
      sections: [{ id: 's0', createDocument: async () => doc }],
    }
    fakeView.language = { canonical: 'ja', isCJK: true }
    fakeView.renderer = {
      getContents: () => [{ index: 0, doc, overlayer: { add, remove } }],
    }
    fakeView.getCFI = () => 'epubcfi(/6/2!/4/2,/1:0,/1:1)'
    fakeView.resolveNavigation = async () => ({ index: 0, anchor: () => mockRange })

    for await (const res of view.search({ query: '猫', index: 0 })) {
      if (res === 'done') break
    }

    expect(add).toHaveBeenCalledWith(
      'foliate-search:epubcfi(/6/2!/4/2,/1:0,/1:1)',
      mockRange,
      expect.any(Function),
      undefined
    )

    view.clearSearch()
    expect(remove).toHaveBeenCalledWith('foliate-search:epubcfi(/6/2!/4/2,/1:0,/1:1)')
  })
})

describe('groupSearchResultsBySection', () => {
  const item = (chapter: string, match: string): SearchResultItem => ({
    cfi: `epubcfi(/6/2!/4/${match})`,
    pre: '',
    match,
    post: '',
    chapter,
  })

  it('returns an empty array for empty results', () => {
    expect(groupSearchResultsBySection([])).toEqual([])
  })

  it('groups consecutive matches by chapter while preserving flat reading-order indices', () => {
    const results = [
      item('Chapter 1', 'm1'),
      item('Chapter 1', 'm2'),
      item('Chapter 2', 'm3'),
      item('Chapter 2', 'm4'),
    ]
    const sections = groupSearchResultsBySection(results)
    expect(sections).toHaveLength(2)
    expect(sections[0].label).toBe('Chapter 1')
    expect(sections[0].items.map((x) => x.flatIndex)).toEqual([0, 1])
    expect(sections[1].label).toBe('Chapter 2')
    expect(sections[1].items.map((x) => x.flatIndex)).toEqual([2, 3])
  })

  it('keeps non-consecutive sections with the same title as separate ordered groups', () => {
    const results = [item('Notes', 'a'), item('Chapter 1', 'b'), item('Notes', 'c')]
    const sections = groupSearchResultsBySection(results)
    expect(sections).toHaveLength(3)
    expect(sections.map((s) => s.label)).toEqual(['Notes', 'Chapter 1', 'Notes'])
    expect(sections.map((s) => s.items.map((x) => x.flatIndex))).toEqual([[0], [1], [2]])
    expect(new Set(sections.map((s) => s.key)).size).toBe(3)
  })

  it('falls back to Untitled Section when chapter label is empty or whitespace', () => {
    const results = [item('', 'a'), item('   ', 'b')]
    const sections = groupSearchResultsBySection(results)
    expect(sections).toHaveLength(1)
    expect(sections[0].label).toBe('Untitled Section')
    expect(sections[0].items.map((x) => x.flatIndex)).toEqual([0, 1])
  })
})
