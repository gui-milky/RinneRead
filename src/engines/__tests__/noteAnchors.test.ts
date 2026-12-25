import { describe, expect, it } from 'vitest'
import {
  areCfiRangesEqual,
  findNoteByCfi,
  findNoteHitAtPoint,
  selectNoteRangeInDocument,
} from '@/engines/noteAnchors'
import type { Note } from '@/types/models'

function makeNote(overrides: Partial<Note> & { id: string; cfiRange: string }): Note {
  return {
    bookHash: 'book-1',
    bookTitle: '古書店の春',
    chapterTitle: '第一章',
    highlightText: '木造の古書店',
    quotedLine: '古い木造の古書店の窓を開けた。',
    noteBody: 'Existing commentary',
    color: 'sakura',
    tags: ['vocab'],
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  }
}

describe('Note Anchor Matching & Hit-Testing', () => {
  it('compares EPUB CFI ranges by exact string and structural equivalence', () => {
    const base = 'epubcfi(/6/8!/4/2/10,/1:2,/1:8)'
    const withId = 'epubcfi(/6/8[ch1]!/4/2/10[p1],/1:2,/1:8)'
    const differentEnd = 'epubcfi(/6/8!/4/2/10,/1:2,/1:9)'
    const differentStart = 'epubcfi(/6/8!/4/2/10,/1:3,/1:8)'
    const differentChapter = 'epubcfi(/6/10!/4/2/10,/1:2,/1:8)'

    expect(areCfiRangesEqual(base, base)).toBe(true)
    expect(areCfiRangesEqual(base, withId)).toBe(true)
    expect(areCfiRangesEqual(base, differentEnd)).toBe(false)
    expect(areCfiRangesEqual(base, differentStart)).toBe(false)
    expect(areCfiRangesEqual(base, differentChapter)).toBe(false)
    expect(areCfiRangesEqual('', base)).toBe(false)
    expect(areCfiRangesEqual('not-a-cfi', base)).toBe(false)
  })

  it('finds an existing note only at the exact CFI range and prefers the most recently updated duplicate', () => {
    const cfi = 'epubcfi(/6/8!/4/2/10,/1:2,/1:8)'
    const otherPageCfi = 'epubcfi(/6/12!/4/2/4,/1:0,/1:6)'

    const older = makeNote({ id: 'n-old', cfiRange: cfi, updatedAt: 100, createdAt: 100 })
    const newer = makeNote({
      id: 'n-new',
      cfiRange: 'epubcfi(/6/8[ch1]!/4/2/10,/1:2,/1:8)',
      updatedAt: 250,
      createdAt: 120,
    })
    const sameTextElsewhere = makeNote({ id: 'n-other', cfiRange: otherPageCfi, updatedAt: 300 })

    expect(findNoteByCfi([older, newer, sameTextElsewhere], cfi)?.id).toBe('n-new')
    expect(findNoteByCfi([sameTextElsewhere], cfi)).toBeNull()
    expect(findNoteByCfi([older], null)).toBeNull()
  })

  it('hit-tests live chapter note ranges, respects edge padding, ignores other chapters, and picks the tightest overlapping note', () => {
    const doc = document.implementation.createHTMLDocument('chapter')
    doc.body.innerHTML = '<p>古い木造の古書店の窓を開けた。</p>'
    const textNode = doc.body.querySelector('p')!.firstChild as Text

    const sentenceNote = makeNote({
      id: 'note-sentence',
      cfiRange: 'epubcfi(/6/8!/4/2/2,/1:0,/1:14)',
      highlightText: '古い木造の古書店の窓を開けた',
      updatedAt: 200,
    })
    const wordNote = makeNote({
      id: 'note-word',
      cfiRange: 'epubcfi(/6/8!/4/2/2,/1:2,/1:8)',
      highlightText: '木造の古書店',
      updatedAt: 150,
    })
    const otherChapterNote = makeNote({
      id: 'note-other-ch',
      cfiRange: 'epubcfi(/6/10!/4/2/2,/1:0,/1:5)',
      highlightText: '別の章',
      updatedAt: 500,
    })

    const sentenceRect1 = new DOMRect(20, 40, 220, 22)
    const sentenceRect2 = new DOMRect(20, 68, 120, 22)
    const wordRect = new DOMRect(60, 40, 96, 22)

    const makeMockRange = (start: number, end: number, rects: DOMRect[]): Range => {
      const r = doc.createRange()
      r.setStart(textNode, start)
      r.setEnd(textNode, end)
      r.getClientRects = () => rects as unknown as DOMRectList
      return r
    }

    const resolveCfi = (cfi: string) => {
      if (cfi === sentenceNote.cfiRange) {
        return {
          index: 3,
          anchor: () => makeMockRange(0, 14, [sentenceRect1, sentenceRect2]),
        }
      }
      if (cfi === wordNote.cfiRange) {
        return {
          index: 3,
          anchor: () => makeMockRange(2, 8, [wordRect]),
        }
      }
      if (cfi === otherChapterNote.cfiRange) {
        return {
          index: 4,
          anchor: () => makeMockRange(0, 5, [wordRect]),
        }
      }
      return undefined
    }

    const notes = [otherChapterNote, sentenceNote, wordNote]

    // Clicking inside the overlapping word picks the tighter wordNote over the outer sentenceNote
    const innerHit = findNoteHitAtPoint({
      doc,
      chapterIndex: 3,
      notes,
      resolveCfi,
      clientX: 100,
      clientY: 50,
    })
    expect(innerHit?.note.id).toBe('note-word')
    expect(innerHit?.range.toString()).toBe('木造の古書店')

    // Clicking on the wrapped second line of the sentence hits sentenceNote (including 2px edge padding)
    const wrappedHit = findNoteHitAtPoint({
      doc,
      chapterIndex: 3,
      notes,
      resolveCfi,
      clientX: 142,
      clientY: 75,
    })
    expect(wrappedHit?.note.id).toBe('note-sentence')
    expect(wrappedHit?.range.toString()).toBe('古い木造の古書店の窓を開けた')

    // Clicking outside all rects returns null
    const miss = findNoteHitAtPoint({
      doc,
      chapterIndex: 3,
      notes,
      resolveCfi,
      clientX: 300,
      clientY: 200,
    })
    expect(miss).toBeNull()
  })

  it('wraps the iframe document selection around the full note range', () => {
    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    try {
      const doc = iframe.contentDocument!
      doc.body.innerHTML = '<p>古い木造の古書店の窓を開けた。</p>'
      const textNode = doc.body.querySelector('p')!.firstChild as Text

      // Start with a partial browser double-click selection ("古書")
      const partial = doc.createRange()
      partial.setStart(textNode, 5)
      partial.setEnd(textNode, 7)
      const sel = doc.defaultView!.getSelection()!
      sel.removeAllRanges()
      sel.addRange(partial)
      expect(sel.toString()).toBe('古書')

      // Expand to full note range ("木造の古書店")
      const fullNoteRange = doc.createRange()
      fullNoteRange.setStart(textNode, 2)
      fullNoteRange.setEnd(textNode, 8)

      expect(selectNoteRangeInDocument(doc, fullNoteRange)).toBe(true)
      expect(sel.rangeCount).toBe(1)
      expect(sel.toString()).toBe('木造の古書店')
    } finally {
      iframe.remove()
    }
  })
})
