import { collapse, compare } from '@foliate/epubcfi.js'
import { cleanRangeText } from '@/engines/highlightLayer'
import type { Bookmark } from '@/types/models'

export const BOOKMARK_EXCERPT_MAX_CHARS = 30

const IGNORED_EXCERPT_TAGS = new Set(['RT', 'RP', 'RTC', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG'])
const FLASH_SENTENCE_BREAK = new Set(['。', '！', '？', '!', '?'])

function isInsideIgnoredExcerptTag(node: Node): boolean {
  let curr: Node | null = node.parentNode
  while (curr && curr.nodeType === Node.ELEMENT_NODE) {
    if (IGNORED_EXCERPT_TAGS.has((curr as Element).tagName.toUpperCase())) {
      return true
    }
    curr = curr.parentNode
  }
  return false
}

/**
 * Normalizes an optional bookmark title: trims surrounding whitespace and
 * converts empty strings to `null` so untitled bookmarks never render a title.
 */
export function normalizeBookmarkTitle(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : null
}

/**
 * Strips `U+FFFC`/`U+FEFF`, collapses whitespace, and truncates to at most
 * `maxChars` Unicode characters (default 30, including trailing `…`).
 */
export function truncateBookmarkExcerpt(
  raw: string | null | undefined,
  maxChars = BOOKMARK_EXCERPT_MAX_CHARS
): string | null {
  if (typeof raw !== 'string' || maxChars <= 0) return null
  const cleaned = raw
    .replace(/[\uFFFC\uFEFF]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return null

  const chars = Array.from(cleaned)
  if (chars.length <= maxChars) return cleaned
  const keep = Math.max(1, maxChars - 1)
  return `${chars.slice(0, keep).join('').trimEnd()}…`
}

/**
 * Extracts a clean base-text snippet (ignoring furigana `<rt>`/`<rp>`) from
 * a visible page DOM `Range`, capped at `maxChars` (default 30).
 */
export function extractBookmarkExcerptFromRange(
  range: Range | null | undefined,
  maxChars = BOOKMARK_EXCERPT_MAX_CHARS
): string | null {
  if (!range) return null
  try {
    return truncateBookmarkExcerpt(cleanRangeText(range), maxChars)
  } catch {
    return null
  }
}

/**
 * Collapses a page range CFI (e.g. from `foliate-view` relocate) to its start
 * point so jumps land at the start of the bookmarked page and page matching
 * stays resilient across font-size or window reflows.
 */
export function canonicalizeBookmarkCfi(pageCfi: string): string {
  const trimmed = pageCfi.trim()
  if (!trimmed) return ''
  try {
    return collapse(trimmed, false)
  } catch {
    return trimmed
  }
}

/**
 * Sorts bookmarks in exact EPUB reading order using `epubcfi.compare`,
 * falling back to `progress` then `createdAt` if CFIs are equal or unparseable.
 */
export function sortBookmarksByCfi(bookmarks: readonly Bookmark[]): Bookmark[] {
  return [...bookmarks].sort((a, b) => {
    try {
      const cmp = compare(collapse(a.cfi, false), collapse(b.cfi, false))
      if (cmp !== 0) return cmp
    } catch {
      // Fall through to progress / creation order
    }
    if (a.progress !== b.progress) return a.progress - b.progress
    return a.createdAt - b.createdAt
  })
}

/**
 * Returns every bookmark whose start CFI falls within the currently visible
 * page CFI range `[pageStart, pageEnd]`, falling back safely to exact string
 * matching if a CFI cannot be parsed.
 */
export function findBookmarksOnPage(
  bookmarks: readonly Bookmark[],
  currentPageCfi: string | null | undefined
): Bookmark[] {
  if (!currentPageCfi || bookmarks.length === 0) return []

  let pageStart: string | null = null
  let pageEnd: string | null = null
  try {
    pageStart = collapse(currentPageCfi, false)
    pageEnd = collapse(currentPageCfi, true)
  } catch {
    pageStart = null
    pageEnd = null
  }

  const matched: Bookmark[] = []
  for (const bookmark of bookmarks) {
    if (!bookmark.cfi) continue
    if (pageStart && pageEnd) {
      try {
        const bmStart = collapse(bookmark.cfi, false)
        if (compare(bmStart, pageStart) >= 0 && compare(bmStart, pageEnd) <= 0) {
          matched.push(bookmark)
          continue
        }
      } catch {
        // Fall through to exact string equality fallback below
      }
    }
    if (bookmark.cfi === currentPageCfi) {
      matched.push(bookmark)
    }
  }

  return matched
}

/**
 * Expands a resolved bookmark anchor (collapsed point `Range`, non-collapsed
 * `Range`, or `Element`) into a non-empty highlight `Range` covering up to
 * `maxChars` of base text (skipping `<rt>`/`<rp>`), so Foliate's `Overlayer`
 * can flash a visible highlight in both Horizontal and Vertical modes.
 */
export function expandAnchorRangeForFlash(
  doc: Document,
  target: Range | Element | null | undefined,
  maxChars = BOOKMARK_EXCERPT_MAX_CHARS
): Range | null {
  if (!target || !doc.body) return null

  let anchorNode: Node
  let anchorOffset = 0

  if (typeof (target as Range).startContainer === 'object' && (target as Range).startContainer) {
    const r = target as Range
    anchorNode = r.startContainer
    anchorOffset = r.startOffset
  } else if ((target as Node).nodeType === Node.ELEMENT_NODE) {
    anchorNode = target as Element
    anchorOffset = 0
  } else {
    return null
  }

  // Locate the starting base Text node and offset at or after the anchor
  let startText: Text | null = null
  let startOffset = 0

  if (anchorNode.nodeType === Node.TEXT_NODE && !isInsideIgnoredExcerptTag(anchorNode)) {
    const textNode = anchorNode as Text
    const len = textNode.nodeValue?.length ?? 0
    if (anchorOffset < len) {
      startText = textNode
      startOffset = Math.max(0, anchorOffset)
    }
  }

  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  if (!startText) {
    let searchRoot: Node = anchorNode
    if (
      anchorNode.nodeType === Node.ELEMENT_NODE &&
      anchorOffset > 0 &&
      anchorOffset < anchorNode.childNodes.length
    ) {
      searchRoot = anchorNode.childNodes[anchorOffset]
    }
    const probe = doc.createRange()
    try {
      if (searchRoot === anchorNode && anchorNode.nodeType === Node.ELEMENT_NODE) {
        probe.setStart(anchorNode, Math.min(anchorOffset, anchorNode.childNodes.length))
      } else {
        probe.setStartBefore(searchRoot)
      }
      probe.collapse(true)
    } catch {
      return null
    }

    let node = walker.nextNode() as Text | null
    while (node) {
      if (!isInsideIgnoredExcerptTag(node) && (node.nodeValue ?? '').trim().length > 0) {
        const cmp = doc.createRange()
        cmp.selectNodeContents(node)
        if (cmp.compareBoundaryPoints(Range.END_TO_START, probe) >= 0) {
          startText = node
          startOffset = 0
          break
        }
      }
      node = walker.nextNode() as Text | null
    }
  } else {
    walker.currentNode = startText
  }

  if (!startText) {
    // Fallback for image/illustration-only elements with no text nodes
    if (anchorNode.nodeType === Node.ELEMENT_NODE) {
      try {
        const elRange = doc.createRange()
        elRange.selectNode(anchorNode)
        return elRange
      } catch {
        return null
      }
    }
    return null
  }

  // Advance forward from (startText, startOffset) up to maxChars or sentence break
  let endText: Text = startText
  let endOffset = startOffset
  let collected = 0
  let curr: Text | null = startText
  let currStart = startOffset

  while (curr && collected < maxChars) {
    if (!isInsideIgnoredExcerptTag(curr)) {
      const val = curr.nodeValue ?? ''
      let idx = currStart
      while (idx < val.length && collected < maxChars) {
        const ch = val[idx]
        if (ch === '\n') {
          if (collected > 0) {
            curr = null
            break
          }
          idx += 1
          continue
        }
        idx += 1
        if (ch.trim().length > 0) {
          collected += 1
        }
        endText = curr
        endOffset = idx
        if (collected > 0 && FLASH_SENTENCE_BREAK.has(ch)) {
          curr = null
          break
        }
      }
      if (!curr) break
    }
    curr = walker.nextNode() as Text | null
    currStart = 0
  }

  if (collected === 0) return null

  try {
    const flashRange = doc.createRange()
    flashRange.setStart(startText, startOffset)
    flashRange.setEnd(endText, endOffset)
    return flashRange.collapsed ? null : flashRange
  } catch {
    return null
  }
}

/**
 * Formats a bookmark's reading progress fraction (0..1) as an integer percentage.
 */
export function formatBookmarkProgress(progress: number): string {
  const clamped = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0
  return `${Math.round(clamped * 100)}%`
}
