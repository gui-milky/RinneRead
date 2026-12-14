import { describe, expect, it } from 'vitest'
import {
  BOOKMARK_EXCERPT_MAX_CHARS,
  canonicalizeBookmarkCfi,
  expandAnchorRangeForFlash,
  extractBookmarkExcerptFromRange,
  findBookmarksOnPage,
  formatBookmarkProgress,
  normalizeBookmarkTitle,
  sortBookmarksByCfi,
  truncateBookmarkExcerpt,
} from '@/engines/bookmarks'
import { sanitizeEpubLabel, sanitizeTocItems } from '@/engines/epubLabel'
import type { Bookmark } from '@/types/models'

function makeBookmark(overrides: Partial<Bookmark> = {}): Bookmark {
  return {
    id: overrides.id ?? 'bm-1',
    bookHash: overrides.bookHash ?? 'book-hash-1',
    cfi: overrides.cfi ?? 'epubcfi(/6/14!/4/2/1:20)',
    title: overrides.title ?? null,
    excerpt: overrides.excerpt ?? null,
    chapterTitle: overrides.chapterTitle ?? '第一章',
    progress: overrides.progress ?? 0.25,
    createdAt: overrides.createdAt ?? 1000,
    updatedAt: overrides.updatedAt ?? 1000,
  }
}

describe('bookmarks engine', () => {
  it('normalizes optional titles by trimming and turning blank values into null', () => {
    expect(normalizeBookmarkTitle(undefined)).toBeNull()
    expect(normalizeBookmarkTitle(null)).toBeNull()
    expect(normalizeBookmarkTitle('')).toBeNull()
    expect(normalizeBookmarkTitle('   \t\n  ')).toBeNull()
    expect(normalizeBookmarkTitle('  Favorite scene  ')).toBe('Favorite scene')
    expect(normalizeBookmarkTitle('大事な場面')).toBe('大事な場面')
  })

  it('truncates excerpts to at most 30 characters and strips U+FFFC/whitespace', () => {
    expect(BOOKMARK_EXCERPT_MAX_CHARS).toBe(30)
    expect(truncateBookmarkExcerpt(null)).toBeNull()
    expect(truncateBookmarkExcerpt('  \uFFFC\uFEFF  ')).toBeNull()
    expect(truncateBookmarkExcerpt('短い文章です。')).toBe('短い文章です。')

    const exactly30 = 'あ'.repeat(30)
    expect(truncateBookmarkExcerpt(exactly30)).toBe(exactly30)

    const longJp = '\uFFFC あの日、僕たちは銀河鉄道に乗って遠い星空の向こうまで旅を続けたのだった。'
    const truncated = truncateBookmarkExcerpt(longJp)
    expect(truncated).not.toBeNull()
    expect(Array.from(truncated!).length).toBe(30)
    expect(truncated!.endsWith('…')).toBe(true)
    expect(truncated!.includes('\uFFFC')).toBe(false)
  })

  it('extracts a 30-character base-text excerpt from a DOM range without furigana <rt>', () => {
    const doc = document.implementation.createHTMLDocument('chapter')
    doc.body.innerHTML =
      '<p><ruby>銀河鉄道<rt>ぎんがてつどう</rt></ruby>の<ruby>夜<rt>よる</rt></ruby>は、とても静かで不思議な光に包まれていて、遠くの空から汽笛が聞こえた。</p>'
    const range = doc.createRange()
    range.selectNodeContents(doc.body.firstElementChild!)

    const excerpt = extractBookmarkExcerptFromRange(range, 30)
    expect(excerpt).not.toBeNull()
    expect(excerpt!.startsWith('銀河鉄道の夜は、')).toBe(true)
    expect(excerpt!.includes('ぎんがてつどう')).toBe(false)
    expect(excerpt!.includes('よる')).toBe(false)
    expect(Array.from(excerpt!).length).toBe(30)
  })

  it('collapses visible page range CFIs to their start point', () => {
    expect(canonicalizeBookmarkCfi('epubcfi(/6/14!/4/2,/1:10,/1:420)')).toBe(
      'epubcfi(/6/14!/4/2/1:10)'
    )
    expect(canonicalizeBookmarkCfi('epubcfi(/6/14!/4/2/1:10)')).toBe('epubcfi(/6/14!/4/2/1:10)')
    expect(canonicalizeBookmarkCfi('   ')).toBe('')
  })

  it('sorts bookmarks in exact EPUB CFI reading order even when progress values tie', () => {
    const bookmarks: Bookmark[] = [
      makeBookmark({
        id: 'ch2',
        cfi: 'epubcfi(/6/16!/4/2/1:0)',
        progress: 0.4,
        createdAt: 1,
      }),
      makeBookmark({
        id: 'ch1-late',
        cfi: 'epubcfi(/6/14!/4/8/1:50)',
        progress: 0.12,
        createdAt: 100,
      }),
      makeBookmark({
        id: 'ch1-early',
        cfi: 'epubcfi(/6/14!/4/2/1:10)',
        progress: 0.12,
        createdAt: 300,
      }),
      makeBookmark({
        id: 'ch1-mid',
        cfi: 'epubcfi(/6/14!/4/4/1:5)',
        progress: 0.12,
        createdAt: 200,
      }),
    ]

    expect(sortBookmarksByCfi(bookmarks).map((b) => b.id)).toEqual([
      'ch1-early',
      'ch1-mid',
      'ch1-late',
      'ch2',
    ])
  })

  it('matches bookmarks inside the visible page CFI range (including multiple on one page)', () => {
    const currentPageRange = 'epubcfi(/6/14!/4/2,/1:100,/1:500)'
    const bookmarks: Bookmark[] = [
      makeBookmark({ id: 'before', cfi: 'epubcfi(/6/14!/4/2/1:50)' }),
      makeBookmark({ id: 'at-start', cfi: 'epubcfi(/6/14!/4/2/1:100)', title: 'Start of page' }),
      makeBookmark({ id: 'in-middle', cfi: 'epubcfi(/6/14!/4/2/1:260)', title: null }),
      makeBookmark({ id: 'at-end', cfi: 'epubcfi(/6/14!/4/2/1:500)' }),
      makeBookmark({ id: 'after', cfi: 'epubcfi(/6/14!/4/2/1:501)' }),
      makeBookmark({ id: 'other-chapter', cfi: 'epubcfi(/6/16!/4/2/1:120)' }),
    ]

    const matches = findBookmarksOnPage(bookmarks, currentPageRange)
    expect(matches.map((b) => b.id)).toEqual(['at-start', 'in-middle', 'at-end'])
  })

  it('matches collapsed point CFIs and falls back safely for unparseable CFIs', () => {
    const pointPage = 'epubcfi(/6/4!/4/2)'
    const bookmarks: Bookmark[] = [
      makeBookmark({ id: 'exact', cfi: 'epubcfi(/6/4!/4/2)' }),
      makeBookmark({ id: 'other', cfi: 'epubcfi(/6/6!/4/2)' }),
      makeBookmark({ id: 'custom-raw', cfi: 'raw-page-token' }),
    ]

    expect(findBookmarksOnPage(bookmarks, pointPage).map((b) => b.id)).toEqual(['exact'])
    expect(findBookmarksOnPage(bookmarks, 'raw-page-token').map((b) => b.id)).toEqual([
      'custom-raw',
    ])
    expect(findBookmarksOnPage(bookmarks, null)).toEqual([])
  })

  it('expands a collapsed bookmark anchor range for flash highlighting without <rt>', () => {
    const doc = document.implementation.createHTMLDocument('chapter')
    doc.body.innerHTML =
      '<p>静かな<ruby>夜<rt>よる</rt></ruby>だった。次の文は続きます。</p>'
    const p = doc.body.firstElementChild!
    const collapsed = doc.createRange()
    collapsed.setStart(p.firstChild!, 0)
    collapsed.collapse(true)

    const expanded = expandAnchorRangeForFlash(doc, collapsed, 30)
    expect(expanded).not.toBeNull()
    expect(expanded!.collapsed).toBe(false)
    expect(extractBookmarkExcerptFromRange(expanded!, 30)).toBe('静かな夜だった。')
  })

  it('formats and clamps progress percentages cleanly', () => {
    expect(formatBookmarkProgress(0)).toBe('0%')
    expect(formatBookmarkProgress(0.426)).toBe('43%')
    expect(formatBookmarkProgress(1)).toBe('100%')
    expect(formatBookmarkProgress(-0.2)).toBe('0%')
    expect(formatBookmarkProgress(1.5)).toBe('100%')
    expect(formatBookmarkProgress(Number.NaN)).toBe('0%')
  })

  it('strips U+FFFC object replacement characters and BOM from EPUB TOC and chapter labels', () => {
    expect(sanitizeEpubLabel('\uFFFC 第一章 変な家')).toBe('第一章 変な家')
    expect(sanitizeEpubLabel('\uFEFF\uFFFC\uFFFC  序章  ')).toBe('序章')
    expect(sanitizeEpubLabel('\uFFFC')).toBe('')
    expect(sanitizeEpubLabel(null)).toBe('')

    const sanitized = sanitizeTocItems([
      {
        label: '\uFFFC 第一章 変な家',
        href: 'ch1.xhtml',
        subitems: [{ label: '\uFFFC 1-1', href: 'ch1.xhtml#s1' }],
      },
    ])
    expect(sanitized[0].label).toBe('第一章 変な家')
    expect(sanitized[0].subitems?.[0].label).toBe('1-1')
  })
})
