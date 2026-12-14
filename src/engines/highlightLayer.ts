import type { FuriganaMode, GlobalVocab, JpToken, ReadingOverride } from '@/types/models'

export interface TextSegment {
  node: Text
  start: number
  end: number
}

export interface ChapterTextIndex {
  plainText: string
  segments: TextSegment[]
}

const IGNORED_TAGS = new Set(['RT', 'RP', 'RTC', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG'])

function isInsideIgnoredTag(node: Node): boolean {
  let curr: Node | null = node.parentNode
  while (curr && curr.nodeType === Node.ELEMENT_NODE) {
    if (IGNORED_TAGS.has((curr as Element).tagName.toUpperCase())) {
      return true
    }
    curr = curr.parentNode
  }
  return false
}

function isRubyFormattingWhitespace(node: Text): boolean {
  const parentTag = node.parentElement?.tagName.toUpperCase()
  if (parentTag !== 'RUBY' && parentTag !== 'RBC') return false
  return /^[\s\u200B\uFEFF]+$/.test(node.nodeValue ?? '')
}

/**
 * Extracts readable plain text and a UTF-16 offset map of DOM Text nodes,
 * skipping `<rt>` / `<rp>` / `<rtc>` furigana and formatting whitespace inside `<ruby>`
 * so tokenization and sentence extraction operate on clean Japanese base text.
 */
export function extractChapterTextIndex(doc: Document): ChapterTextIndex {
  const segments: TextSegment[] = []
  let plainText = ''

  if (!doc.body) return { plainText, segments }

  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode() as Text | null
  while (node) {
    if (!isInsideIgnoredTag(node) && !isRubyFormattingWhitespace(node)) {
      const value = node.nodeValue ?? ''
      if (value.length > 0) {
        const start = plainText.length
        plainText += value
        segments.push({ node, start, end: plainText.length })
      }
    }
    node = walker.nextNode() as Text | null
  }

  return { plainText, segments }
}

/**
 * Binary-search helper finding the token covering a UTF-16 character offset.
 */
export function findTokenAtOffset(tokens: JpToken[], offset: number): JpToken | null {
  let lo = 0
  let hi = tokens.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const tok = tokens[mid]
    if (offset < tok.start) {
      hi = mid - 1
    } else if (offset >= tok.end) {
      lo = mid + 1
    } else {
      return tok
    }
  }
  return null
}

export interface SegmentRange {
  segment: TextSegment
  range: Range
}

/**
 * Splits a `(start, end)` UTF-16 offset span into strict intra-node DOM Ranges
 * per covered base `TextSegment`, never crossing `<ruby>` or `<rt>` boundaries.
 */
export function offsetsToRanges(
  doc: Document,
  segments: TextSegment[],
  start: number,
  end: number
): SegmentRange[] {
  if (segments.length === 0 || start >= end) return []

  let lo = 0
  let hi = segments.length - 1
  let firstIdx = segments.length
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (segments[mid].end > start) {
      firstIdx = mid
      hi = mid - 1
    } else {
      lo = mid + 1
    }
  }

  const results: SegmentRange[] = []
  for (let i = firstIdx; i < segments.length; i++) {
    const seg = segments[i]
    if (seg.start >= end) break
    const localStart = Math.max(start, seg.start) - seg.start
    const localEnd = Math.min(end, seg.end) - seg.start
    if (localStart >= localEnd) continue
    try {
      const range = doc.createRange()
      range.setStart(seg.node, Math.min(localStart, seg.node.length))
      range.setEnd(seg.node, Math.min(localEnd, seg.node.length))
      results.push({ segment: seg, range })
    } catch {
      // Ignore detached or mutated text nodes
    }
  }
  return results
}

/**
 * Converts a `(start, end)` UTF-16 offset span in `plainText` back into a live DOM Range.
 */
export function offsetsToRange(
  doc: Document,
  segments: TextSegment[],
  start: number,
  end: number
): Range | null {
  if (segments.length === 0 || start >= end) return null

  const findSeg = (pos: number, isEnd: boolean): { node: Text; offset: number } | null => {
    let lo = 0
    let hi = segments.length - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const seg = segments[mid]
      if (pos < seg.start) {
        hi = mid - 1
      } else if (pos > seg.end || (!isEnd && pos === seg.end)) {
        lo = mid + 1
      } else {
        return { node: seg.node, offset: pos - seg.start }
      }
    }
    return null
  }

  const s = findSeg(start, false)
  const e = findSeg(end, true)
  if (!s || !e) return null

  try {
    const range = doc.createRange()
    range.setStart(s.node, Math.min(s.offset, s.node.length))
    range.setEnd(e.node, Math.min(e.offset, e.node.length))
    return range
  } catch {
    return null
  }
}

/**
 * Computes the global UTF-16 offset for a DOM `(Text, localOffset)` point inside `segments`.
 */
export function domPointToOffset(
  segments: TextSegment[],
  targetNode: Node,
  localOffset: number
): number | null {
  for (const seg of segments) {
    if (seg.node === targetNode) {
      return seg.start + localOffset
    }
  }
  return null
}

const SENTENCE_END_CHARS = new Set(['。', '！', '？', '!', '?', '\n'])

/**
 * Extracts the surrounding Japanese sentence for a selected DOM Range,
 * ignoring `<rt>` furigana so the "grey line" saved beneath a Note Card title
 * is always a crisp, readable sentence.
 */
export function extractSurroundingSentence(range: Range): string {
  const container = range.commonAncestorContainer
  let block: Element | null =
    container.nodeType === Node.ELEMENT_NODE
      ? (container as Element)
      : container.parentElement

  while (
    block &&
    block.parentElement &&
    !['P', 'DIV', 'LI', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'SECTION'].includes(
      block.tagName.toUpperCase()
    )
  ) {
    block = block.parentElement
  }

  if (!block) return range.toString().trim()

  const doc = range.startContainer.ownerDocument
  if (!doc) return range.toString().trim()

  // Walk text nodes inside block excluding <rt>/<rp>
  const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT)
  let blockText = ''
  let selStart = -1
  let selEnd = -1

  let node = walker.nextNode() as Text | null
  while (node) {
    if (!isInsideIgnoredTag(node) && !isRubyFormattingWhitespace(node)) {
      const startPos = blockText.length
      const val = node.nodeValue ?? ''
      if (node === range.startContainer) {
        selStart = startPos + range.startOffset
      }
      if (node === range.endContainer) {
        selEnd = startPos + range.endOffset
      }
      blockText += val
    }
    node = walker.nextNode() as Text | null
  }

  if (blockText.trim().length === 0) {
    return range.toString().trim()
  }

  if (selStart < 0 || selEnd < 0) {
    const rawSelected = cleanRangeText(range)
    const idx = blockText.indexOf(rawSelected)
    if (idx >= 0) {
      selStart = idx
      selEnd = idx + rawSelected.length
    } else {
      return blockText.trim()
    }
  }

  // Walk backward to previous sentence boundary
  let left = selStart
  while (left > 0) {
    const prev = blockText[left - 1]
    if (SENTENCE_END_CHARS.has(prev)) break
    left -= 1
  }

  // Walk forward to next sentence boundary (inclusive of 。！？)
  let right = selEnd
  while (right < blockText.length) {
    const ch = blockText[right]
    right += 1
    if (SENTENCE_END_CHARS.has(ch)) {
      if (right < blockText.length && (blockText[right] === '」' || blockText[right] === '』')) {
        right += 1
      }
      break
    }
  }

  return blockText.slice(left, right).replace(/\s+/g, ' ').trim()
}

/**
 * Extracts selected text from a Range while stripping any `<rt>` / `<rp>` furigana text.
 */
export function cleanRangeText(range: Range): string {
  const fragment = range.cloneContents()
  fragment.querySelectorAll('rt, rp').forEach((el) => el.remove())
  return (fragment.textContent ?? '').replace(/\s+/g, ' ').trim()
}

export interface MarkedVocabSpan {
  start: number
  end: number
  surface: string
  vocab: GlobalVocab
}

export interface MarkedVocabHit {
  span: MarkedVocabSpan
  vocab: GlobalVocab
  ranges: Range[]
  rubies: Element[]
  rect: DOMRect
}

export function findMarkedVocabForToken(
  tok: JpToken,
  vocabByLemma: Map<string, GlobalVocab>
): GlobalVocab | null {
  const vocab = vocabByLemma.get(tok.lemma) ?? vocabByLemma.get(tok.surface)
  if (!vocab || vocab.status === 'known' || vocab.status === 'ignored') return null
  return vocab
}

export function findMarkedVocabSpanAtOffset(
  spans: MarkedVocabSpan[],
  offset: number
): MarkedVocabSpan | null {
  let lo = 0
  let hi = spans.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const span = spans[mid]
    if (offset < span.start) {
      hi = mid - 1
    } else if (offset >= span.end) {
      lo = mid + 1
    } else {
      return span
    }
  }
  return null
}

/**
 * Resolves all marked Global Vocabulary spans across `plainText` in two passes:
 * 1. Token matches (covers conjugated forms via lemmatization).
 * 2. Direct saved-lemma scan (catches author-furigana / rare / Vibrato-split / custom-override words).
 */
export function resolveMarkedVocabSpans(
  plainText: string,
  tokens: JpToken[],
  vocabByLemma: Map<string, GlobalVocab>
): MarkedVocabSpan[] {
  const spans: MarkedVocabSpan[] = []

  for (const tok of tokens) {
    const vocab = findMarkedVocabForToken(tok, vocabByLemma)
    if (!vocab) continue
    spans.push({ start: tok.start, end: tok.end, surface: tok.surface, vocab })
  }

  if (!plainText) {
    return spans.sort((a, b) => a.start - b.start)
  }

  const seenLemmas = new Set<string>()
  const markedVocabs: GlobalVocab[] = []
  for (const v of vocabByLemma.values()) {
    if (v.status === 'known' || v.status === 'ignored') continue
    if (!v.lemma || seenLemmas.has(v.lemma)) continue
    seenLemmas.add(v.lemma)
    markedVocabs.push(v)
  }
  markedVocabs.sort((a, b) => b.lemma.length - a.lemma.length)

  const isStrictlyInsideLongerToken = (start: number, end: number): boolean => {
    const tok = findTokenAtOffset(tokens, start)
    return Boolean(
      tok && tok.start <= start && tok.end >= end && tok.end - tok.start > end - start
    )
  }

  for (const vocab of markedVocabs) {
    const lemma = vocab.lemma
    let pos = 0
    while (pos <= plainText.length - lemma.length) {
      const idx = plainText.indexOf(lemma, pos)
      if (idx === -1) break
      const end = idx + lemma.length

      if (isStrictlyInsideLongerToken(idx, end)) {
        pos = idx + 1
        continue
      }

      let blocked = false
      for (const s of spans) {
        if (s.start < end && s.end > idx && s.end - s.start >= lemma.length) {
          blocked = true
          break
        }
      }
      if (blocked) {
        pos = idx + 1
        continue
      }

      for (let i = spans.length - 1; i >= 0; i--) {
        const s = spans[i]
        if (s.start < end && s.end > idx) {
          spans.splice(i, 1)
        }
      }

      spans.push({ start: idx, end, surface: lemma, vocab })
      pos = end
    }
  }

  spans.sort((a, b) => a.start - b.start)
  return spans
}

function computeRubyBaseBounds(
  segments: TextSegment[]
): Map<Element, { start: number; end: number }> {
  const bounds = new Map<Element, { start: number; end: number }>()
  for (const seg of segments) {
    const ruby = seg.node.parentElement?.closest('ruby')
    if (!ruby) continue
    const prev = bounds.get(ruby)
    if (prev) {
      prev.start = Math.min(prev.start, seg.start)
      prev.end = Math.max(prev.end, seg.end)
    } else {
      bounds.set(ruby, { start: seg.start, end: seg.end })
    }
  }
  return bounds
}

function partitionHighlightTargets(
  doc: Document,
  segments: TextSegment[],
  span: MarkedVocabSpan,
  rubyBounds: Map<Element, { start: number; end: number }>
): { allRanges: Range[]; nonRubyRanges: Range[]; coveredRubies: Element[] } {
  const segRanges = offsetsToRanges(doc, segments, span.start, span.end)
  const allRanges: Range[] = []
  const nonRubyRanges: Range[] = []
  const coveredRubies: Element[] = []
  const seenRubies = new Set<Element>()

  for (const { segment, range } of segRanges) {
    allRanges.push(range)
    const ruby = segment.node.parentElement?.closest('ruby')
    const bounds = ruby ? rubyBounds.get(ruby) : undefined
    if (ruby && bounds && bounds.start >= span.start && bounds.end <= span.end) {
      if (!seenRubies.has(ruby)) {
        seenRubies.add(ruby)
        coveredRubies.push(ruby)
      }
    } else {
      nonRubyRanges.push(range)
    }
  }

  return { allRanges, nonRubyRanges, coveredRubies }
}

export function isPointInRect(
  x: number,
  y: number,
  rect: Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'>,
  padding = 2
): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false
  return (
    x >= rect.left - padding &&
    x <= rect.right + padding &&
    y >= rect.top - padding &&
    y <= rect.bottom + padding
  )
}

export function findMarkedVocabHitAtPoint(params: {
  doc: Document
  segments: TextSegment[]
  markedSpans: MarkedVocabSpan[]
  caretNode: Node
  caretOffset: number
  clientX: number
  clientY: number
  padding?: number
}): MarkedVocabHit | null {
  const {
    doc,
    segments,
    markedSpans,
    caretNode,
    caretOffset,
    clientX,
    clientY,
    padding = 2,
  } = params
  const offset = domPointToOffset(segments, caretNode, caretOffset)
  if (offset === null) return null

  const candidates: MarkedVocabSpan[] = []
  const primary = findMarkedVocabSpanAtOffset(markedSpans, offset)
  if (primary) candidates.push(primary)
  if (offset > 0) {
    const prev = findMarkedVocabSpanAtOffset(markedSpans, offset - 1)
    if (prev && prev !== primary) candidates.push(prev)
  }

  for (const span of candidates) {
    const segRanges = offsetsToRanges(doc, segments, span.start, span.end)
    if (segRanges.length === 0) continue

    let matchedRect: DOMRect | undefined
    for (const { range } of segRanges) {
      const rects = Array.from(range.getClientRects?.() ?? [])
      matchedRect = rects.find((r) => isPointInRect(clientX, clientY, r, padding))
      if (matchedRect) break
    }
    if (!matchedRect) continue

    const rubyBounds = computeRubyBaseBounds(segments)
    const { nonRubyRanges, coveredRubies } = partitionHighlightTargets(
      doc,
      segments,
      span,
      rubyBounds
    )
    return {
      span,
      vocab: span.vocab,
      ranges: nonRubyRanges,
      rubies: coveredRubies,
      rect: matchedRect,
    }
  }

  return null
}

export function setHoveredVocabHighlight(
  doc: Document,
  target: { ranges: Range[]; rubies: Element[] } | null
): void {
  const existingHoverRubies = doc.body?.querySelectorAll('ruby.rinneread-vocab-hover') ?? []
  for (const ruby of existingHoverRubies) {
    ruby.classList.remove('rinneread-vocab-hover')
  }

  const win = doc.defaultView as (Window & {
    CSS?: { highlights?: Map<string, unknown> }
    Highlight?: new (...ranges: AbstractRange[]) => { priority?: number }
  }) | null
  win?.CSS?.highlights?.delete('rinneread-vocab-hover')

  if (!target) return

  for (const ruby of target.rubies) {
    ruby.classList.add('rinneread-vocab-hover')
  }

  if (target.ranges.length > 0 && win?.CSS?.highlights && win.Highlight) {
    const hl = new win.Highlight(...target.ranges)
    if ('priority' in hl) {
      hl.priority = 1
    }
    win.CSS.highlights.set('rinneread-vocab-hover', hl)
  }
}

export interface SimpleRect {
  top: number
  left: number
  bottom: number
  right: number
}

/**
 * Checks whether a canvas-relative pointer coordinate lies inside the narrow corridor
 * connecting a hovered word to its adjacent floating DictionaryPopover.
 */
export function isPointInPopoverBridge(
  x: number,
  y: number,
  anchor: SimpleRect,
  popover: SimpleRect,
  padding = 6
): boolean {
  if (popover.top >= anchor.bottom) {
    return (
      x >= anchor.left - padding &&
      x <= anchor.right + padding &&
      y >= anchor.bottom - 2 &&
      y <= popover.top + 2
    )
  }
  if (popover.bottom <= anchor.top) {
    return (
      x >= anchor.left - padding &&
      x <= anchor.right + padding &&
      y >= popover.bottom - 2 &&
      y <= anchor.top + 2
    )
  }
  if (popover.right <= anchor.left) {
    return (
      x >= popover.right - 2 &&
      x <= anchor.left + 2 &&
      y >= anchor.top - padding &&
      y <= anchor.bottom + padding
    )
  }
  if (popover.left >= anchor.right) {
    return (
      x >= anchor.right - 2 &&
      x <= popover.left + 2 &&
      y >= anchor.top - padding &&
      y <= anchor.bottom + padding
    )
  }
  return false
}

/**
 * Paints Global Vocabulary List highlights across the chapter using a hybrid of
 * `<ruby>` status classes (for ruby-wrapped words) and the CSS Custom Highlight API
 * (`CSS.highlights` with per-segment intra-node ranges) for bare text, with zero DOM node mutation.
 */
export function applyGlobalVocabHighlights(
  doc: Document,
  segments: TextSegment[],
  markedSpans: MarkedVocabSpan[],
  vocabByLemma: Map<string, GlobalVocab>,
  furiganaMode: FuriganaMode
): void {
  const win = doc.defaultView as (Window & {
    CSS?: { highlights?: Map<string, unknown> }
    Highlight?: new (...ranges: AbstractRange[]) => unknown
  }) | null

  // Mark native/auto <ruby> elements for Known words when hide_known is enabled,
  // and clear any previous vocabulary highlight classes before repainting.
  const rubies = doc.body?.querySelectorAll('ruby') ?? []
  for (const ruby of rubies) {
    const clone = ruby.cloneNode(true) as HTMLElement
    clone.querySelectorAll('rt, rp').forEach((el) => el.remove())
    const base = (clone.textContent ?? '').trim()
    const entry = vocabByLemma.get(base)
    if (furiganaMode === 'hide_known' && entry?.status === 'known') {
      ruby.classList.add('rinneread-known')
    } else {
      ruby.classList.remove('rinneread-known')
    }
    ruby.classList.remove(
      'rinneread-vocab-learning',
      'rinneread-vocab-annotated',
      'rinneread-vocab-new',
      'rinneread-vocab-hover'
    )
  }

  const rubyBounds = computeRubyBaseBounds(segments)
  const learningRanges: Range[] = []
  const annotatedRanges: Range[] = []
  const newRanges: Range[] = []

  for (const span of markedSpans) {
    const kind =
      span.vocab.customNote.trim().length > 0
        ? 'annotated'
        : span.vocab.status === 'new'
          ? 'new'
          : 'learning'

    const { nonRubyRanges, coveredRubies } = partitionHighlightTargets(
      doc,
      segments,
      span,
      rubyBounds
    )
    for (const ruby of coveredRubies) {
      ruby.classList.add(`rinneread-vocab-${kind}`)
    }

    if (kind === 'annotated') {
      annotatedRanges.push(...nonRubyRanges)
    } else if (kind === 'new') {
      newRanges.push(...nonRubyRanges)
    } else {
      learningRanges.push(...nonRubyRanges)
    }
  }

  if (!win?.CSS?.highlights || !win.Highlight) return

  win.CSS.highlights.delete('rinneread-vocab-learning')
  win.CSS.highlights.delete('rinneread-vocab-annotated')
  win.CSS.highlights.delete('rinneread-vocab-new')

  if (learningRanges.length > 0) {
    win.CSS.highlights.set('rinneread-vocab-learning', new win.Highlight(...learningRanges))
  }
  if (annotatedRanges.length > 0) {
    win.CSS.highlights.set('rinneread-vocab-annotated', new win.Highlight(...annotatedRanges))
  }
  if (newRanges.length > 0) {
    win.CSS.highlights.set('rinneread-vocab-new', new win.Highlight(...newRanges))
  }
}

interface RubyInjectionItem {
  localStart: number
  localEnd: number
  reading: string
  isKnown: boolean
  isOverride: boolean
}

/**
 * Safely injects `<ruby data-rinneread-auto="1">` tags onto bare text outside
 * existing author `<ruby>` elements:
 * 1. Pinned per-book Name Readings (`readingOverrides`) via direct longest-match
 *    scan — always active even when Dynamic Auto-Furigana is off, supporting
 *    non-kanji ateji and never hidden by `Hide Known`.
 * 2. Dynamic Auto-Furigana (`enabled && tokens.length > 0`) onto remaining bare
 *    Kanji tokens that do not overlap a pinned Name Reading.
 */
export function applyAutoFurigana(
  doc: Document,
  tokens: JpToken[],
  enabled: boolean,
  vocabByLemma: Map<string, GlobalVocab>,
  furiganaMode: FuriganaMode,
  readingOverrides: readonly ReadingOverride[] = []
): void {
  // Always unwrap any previous auto-injected ruby first (idempotent)
  const existing = doc.body?.querySelectorAll('ruby[data-rinneread-auto="1"]') ?? []
  for (const ruby of existing) {
    ruby.querySelectorAll('rt, rp').forEach((el) => el.remove())
    const text = doc.createTextNode(ruby.textContent ?? '')
    ruby.replaceWith(text)
  }
  doc.body?.normalize()

  const sortedOverrides = readingOverrides
    .map((o) => ({
      surface: o.surface.trim(),
      customReading: o.customReading.trim(),
    }))
    .filter((o) => o.surface.length > 0 && o.customReading.length > 0)
    .sort((a, b) => b.surface.length - a.surface.length)

  if (!doc.body || (!enabled && sortedOverrides.length === 0)) return

  const index = extractChapterTextIndex(doc)
  const perNode = new Map<Text, RubyInjectionItem[]>()

  // Pass 1: Direct longest-match scan for pinned per-book Name Readings
  if (sortedOverrides.length > 0) {
    for (const seg of index.segments) {
      if (seg.node.parentElement?.closest('ruby')) continue
      const raw = seg.node.nodeValue ?? ''
      if (!raw) continue

      let pos = 0
      while (pos < raw.length) {
        let matched: { surface: string; customReading: string } | null = null
        for (const ov of sortedOverrides) {
          if (raw.startsWith(ov.surface, pos)) {
            matched = ov
            break
          }
        }
        if (matched) {
          const list = perNode.get(seg.node) ?? []
          list.push({
            localStart: pos,
            localEnd: pos + matched.surface.length,
            reading: matched.customReading,
            isKnown: false,
            isOverride: true,
          })
          perNode.set(seg.node, list)
          pos += matched.surface.length
        } else {
          pos += 1
        }
      }
    }
  }

  // Pass 2: Dynamic Auto-Furigana for bare Kanji tokens (yields to Name Readings)
  if (enabled && tokens.length > 0) {
    for (const tok of tokens) {
      if (!tok.hasKanji || !tok.reading || tok.reading === tok.surface) continue
      for (const seg of index.segments) {
        if (tok.start >= seg.start && tok.end <= seg.end) {
          // Never inject inside an existing author <ruby>
          if (seg.node.parentElement?.closest('ruby')) break
          const localStart = tok.start - seg.start
          const localEnd = tok.end - seg.start
          const list = perNode.get(seg.node) ?? []
          const overlapsOverride = list.some(
            (item) => item.isOverride && localStart < item.localEnd && localEnd > item.localStart
          )
          if (overlapsOverride) break

          const vocab = vocabByLemma.get(tok.lemma)
          list.push({
            localStart,
            localEnd,
            reading: tok.reading,
            isKnown: furiganaMode === 'hide_known' && vocab?.status === 'known',
            isOverride: false,
          })
          perNode.set(seg.node, list)
          break
        }
      }
    }
  }

  for (const [textNode, items] of perNode) {
    const raw = textNode.nodeValue ?? ''
    items.sort((a, b) => a.localStart - b.localStart)
    const frag = doc.createDocumentFragment()
    let cursor = 0

    for (const item of items) {
      if (item.localStart < cursor) continue
      if (item.localStart > cursor) {
        frag.appendChild(doc.createTextNode(raw.slice(cursor, item.localStart)))
      }
      const ruby = doc.createElement('ruby')
      ruby.setAttribute('data-rinneread-auto', '1')
      if (item.isOverride) {
        ruby.setAttribute('data-rinneread-override', '1')
      }
      if (item.isKnown) {
        ruby.classList.add('rinneread-known')
      }
      ruby.appendChild(doc.createTextNode(raw.slice(item.localStart, item.localEnd)))
      const rt = doc.createElement('rt')
      rt.textContent = item.reading
      ruby.appendChild(rt)
      frag.appendChild(ruby)
      cursor = item.localEnd
    }

    if (cursor < raw.length) {
      frag.appendChild(doc.createTextNode(raw.slice(cursor)))
    }
    textNode.replaceWith(frag)
  }
}
