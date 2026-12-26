import type { FoliateOverlayer, FoliateRangeLike } from '@foliate/view.js'
import {
  VOCAB_HIGHLIGHT_STYLES,
  type VocabHighlightKind,
  type VocabHighlightStyle,
} from '@/theme/appearance'
import type { FuriganaMode, GlobalVocab, JpToken, ReadingOverride } from '@/types/models'

export function katakanaToHiragana(input: string): string {
  let out = ''
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i)
    if (code >= 0x30a1 && code <= 0x30f6) {
      out += String.fromCharCode(code - 0x60)
    } else {
      out += input[i]
    }
  }
  return out
}

export function hasKanji(input: string): boolean {
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i)
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      code === 0x3005 // 々
    ) {
      return true
    }
  }
  return false
}

export interface VocabLookupIndex {
  byForm: Map<string, GlobalVocab[]>
  byFormHira: Map<string, GlobalVocab[]>
  allVocab: GlobalVocab[]
}

export type VocabLookupSource = VocabLookupIndex | Map<string, GlobalVocab>

function isVocabActive(v: GlobalVocab): boolean {
  return v.status !== 'known' && v.status !== 'ignored'
}

/**
 * Builds a clean multi-form index over Global Vocabulary entries.
 * - Preserves all homographs sharing the same `lemma` with different `reading`s.
 * - Indexes `lemma` and explicit `surfaceForms` (plus katakana->hiragana normalized forms
 *   of those explicit forms only, never blindly matching kanji readings against kana).
 */
export function buildVocabIndex(vocabList: readonly GlobalVocab[]): VocabLookupIndex {
  const byForm = new Map<string, GlobalVocab[]>()
  const byFormHira = new Map<string, GlobalVocab[]>()
  const allVocab = [...vocabList]

  const pushUnique = (map: Map<string, GlobalVocab[]>, key: string, v: GlobalVocab) => {
    if (!key) return
    const list = map.get(key)
    if (!list) {
      map.set(key, [v])
    } else if (!list.some((item) => item.id === v.id)) {
      list.push(v)
    }
  }

  for (const v of allVocab) {
    const forms = [v.lemma, ...(v.surfaceForms ?? [])]
    for (const raw of forms) {
      const form = raw?.trim()
      if (!form) continue
      pushUnique(byForm, form, v)
      const hira = katakanaToHiragana(form)
      if (hira !== form) {
        pushUnique(byFormHira, hira, v)
      } else {
        pushUnique(byFormHira, form, v)
      }
    }
  }

  return { byForm, byFormHira, allVocab }
}

export function ensureVocabIndex(source: VocabLookupSource): VocabLookupIndex {
  if (source instanceof Map) {
    return buildVocabIndex(Array.from(source.values()))
  }
  return source
}

function pickBestCandidate(
  candidates: readonly GlobalVocab[] | undefined,
  tokenReading?: string,
  activeOnly = false
): GlobalVocab | null {
  if (!candidates || candidates.length === 0) return null

  const normalizedReading = tokenReading ? katakanaToHiragana(tokenReading) : ''
  const score = (v: GlobalVocab): number => {
    let s = 0
    if (normalizedReading && v.reading === normalizedReading) s += 4
    if (isVocabActive(v)) s += 2
    return s
  }

  let best = candidates[0]
  let bestScore = score(best)
  for (let i = 1; i < candidates.length; i++) {
    const curr = candidates[i]
    const currScore = score(curr)
    if (currScore > bestScore || (currScore === bestScore && curr.updatedAt > best.updatedAt)) {
      best = curr
      bestScore = currScore
    }
  }
  if (activeOnly && !isVocabActive(best)) return null
  return best
}

export function lookupVocabForForm(
  source: VocabLookupSource,
  form: string,
  tokenReading?: string,
  activeOnly = false
): GlobalVocab | null {
  if (!form) return null
  const index = ensureVocabIndex(source)
  const exact = pickBestCandidate(index.byForm.get(form), tokenReading, activeOnly)
  if (exact) return exact
  const hira = katakanaToHiragana(form)
  return pickBestCandidate(index.byFormHira.get(hira), tokenReading, activeOnly)
}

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
  rect: DOMRect
}

export function findMarkedVocabForToken(
  tok: JpToken,
  vocabSource: VocabLookupSource
): GlobalVocab | null {
  const index = ensureVocabIndex(vocabSource)
  return (
    lookupVocabForForm(index, tok.lemma, tok.reading, true) ??
    lookupVocabForForm(index, tok.surface, tok.reading, true)
  )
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

const RENDAKU_INITIAL_MAP: Record<string, readonly string[]> = {
  か: ['が'],
  き: ['ぎ'],
  く: ['ぐ'],
  け: ['げ'],
  こ: ['ご'],
  さ: ['ざ'],
  し: ['じ'],
  す: ['ず'],
  せ: ['ぜ'],
  そ: ['ぞ'],
  た: ['だ'],
  ち: ['ぢ', 'じ'],
  つ: ['づ', 'ず'],
  て: ['で'],
  と: ['ど'],
  は: ['ば', 'ぱ'],
  ひ: ['び', 'ぴ'],
  ふ: ['ぶ', 'ぷ'],
  へ: ['べ', 'ぺ'],
  ほ: ['ぼ', 'ぽ'],
}

function isCompoundNounToken(tok: JpToken): boolean {
  return tok.pos === '名詞' || tok.pos === 'n' || (tok.pos === 'dict' && tok.surface === tok.lemma)
}

function isSubTokenReadingCompatible(
  vocabReading: string,
  tokenReading: string,
  position: 'start' | 'middle' | 'end'
): boolean {
  const vRead = katakanaToHiragana(vocabReading.trim())
  const tRead = katakanaToHiragana(tokenReading.trim())
  if (!vRead || !tRead || hasKanji(vRead) || hasKanji(tRead)) return true

  const candidates = [vRead]
  if (position !== 'start') {
    const voiced = RENDAKU_INITIAL_MAP[vRead[0]]
    if (voiced) {
      const rest = vRead.slice(1)
      for (const ch of voiced) {
        candidates.push(ch + rest)
      }
    }
  }

  if (position === 'start') return candidates.some((c) => tRead.startsWith(c))
  if (position === 'end') return candidates.some((c) => tRead.endsWith(c))
  return candidates.some((c) => tRead.includes(c))
}

/**
 * Resolves all marked Global Vocabulary spans across `plainText` in two passes:
 * 1. Token & contiguous multi-token matches (2..=6 tokens down to 1, supporting conjugated
 *    single morphemes AND Vibrato-split conjugated compounds like `もったいなかった`,
 *    `さりげなく`, `おちついて`, `気が付いた`, `勉強した`).
 * 2. Direct scan across every saved `lemma` and `surfaceForms` (catches author-furigana /
 *    rare / unsegmented / custom-saved words, plus reading-compatible kanji components
 *    inside unmatched compound-noun tokens like `支度` in `帰り支度`).
 */
export function resolveMarkedVocabSpans(
  plainText: string,
  tokens: JpToken[],
  vocabSource: VocabLookupSource
): MarkedVocabSpan[] {
  const index = ensureVocabIndex(vocabSource)
  const spans: MarkedVocabSpan[] = []

  // Pass 1: Longest contiguous token span (up to 6 tokens) down to single token
  let i = 0
  while (i < tokens.length) {
    const maxSpan = Math.min(6, tokens.length - i)
    let matched: {
      spanLen: number
      start: number
      end: number
      surface: string
      vocab: GlobalVocab
    } | null = null

    for (let spanLen = maxSpan; spanLen >= 1; spanLen--) {
      if (spanLen === 1) {
        const tok = tokens[i]
        const vocab = findMarkedVocabForToken(tok, index)
        if (vocab) {
          matched = {
            spanLen: 1,
            start: tok.start,
            end: tok.end,
            surface: tok.surface,
            vocab,
          }
        }
        break
      }

      let contiguous = true
      for (let k = i; k < i + spanLen - 1; k++) {
        if (tokens[k].end !== tokens[k + 1].start) {
          contiguous = false
          break
        }
      }
      if (!contiguous) continue

      let prefixSurface = ''
      let prefixReading = ''
      for (let k = i; k < i + spanLen - 1; k++) {
        prefixSurface += tokens[k].surface
        prefixReading += tokens[k].reading
      }
      const lastTok = tokens[i + spanLen - 1]
      const surfaceJoined = prefixSurface + lastTok.surface
      const lemmatizedJoined = prefixSurface + lastTok.lemma
      const readingJoined = prefixReading + lastTok.reading

      const vocab =
        lookupVocabForForm(index, lemmatizedJoined, readingJoined, true) ??
        lookupVocabForForm(index, surfaceJoined, readingJoined, true)
      if (vocab) {
        matched = {
          spanLen,
          start: tokens[i].start,
          end: lastTok.end,
          surface: surfaceJoined,
          vocab,
        }
        break
      }
    }

    if (matched) {
      spans.push({
        start: matched.start,
        end: matched.end,
        surface: matched.surface,
        vocab: matched.vocab,
      })
      i += matched.spanLen
    } else {
      i += 1
    }
  }

  if (!plainText) {
    return spans.sort((a, b) => a.start - b.start)
  }

  // Pass 2: Direct scan across every active vocab's lemma and surfaceForms (longest first)
  const formGroups = new Map<string, GlobalVocab[]>()
  for (const v of index.allVocab) {
    if (!isVocabActive(v)) continue
    const candidates = [v.lemma, ...(v.surfaceForms ?? [])]
    for (const raw of candidates) {
      const form = raw?.trim()
      if (!form) continue
      const list = formGroups.get(form)
      if (!list) {
        formGroups.set(form, [v])
      } else if (!list.some((item) => item.id === v.id)) {
        list.push(v)
      }
    }
  }
  const formEntries = Array.from(formGroups.entries())
    .map(([form, vocabs]) => ({ form, vocabs }))
    .sort((a, b) => b.form.length - a.form.length)

  const isTokenResolvedInactive = (tok: JpToken): boolean => {
    const resolved =
      lookupVocabForForm(index, tok.lemma, tok.reading, false) ??
      lookupVocabForForm(index, tok.surface, tok.reading, false)
    return Boolean(resolved && !isVocabActive(resolved))
  }

  for (const { form, vocabs } of formEntries) {
    const formHasKanji = hasKanji(form)
    const formCharLen = Array.from(form).length
    let pos = 0
    while (pos <= plainText.length - form.length) {
      const idx = plainText.indexOf(form, pos)
      if (idx === -1) break
      const end = idx + form.length

      const tok = findTokenAtOffset(tokens, idx)
      let matchedVocab: GlobalVocab | null = null

      if (tok && tok.start <= idx && tok.end >= end) {
        if (isTokenResolvedInactive(tok)) {
          pos = idx + 1
          continue
        }

        const isStrictlyInside = tok.end - tok.start > end - idx
        if (isStrictlyInside) {
          if (!isCompoundNounToken(tok) || formCharLen < 2 || !formHasKanji) {
            pos = idx + 1
            continue
          }
          const position: 'start' | 'middle' | 'end' =
            idx === tok.start ? 'start' : end === tok.end ? 'end' : 'middle'
          const compatible = vocabs.filter((v) =>
            isSubTokenReadingCompatible(v.reading, tok.reading, position)
          )
          matchedVocab = pickBestCandidate(compatible, undefined, true)
        } else {
          matchedVocab = pickBestCandidate(vocabs, tok.reading, true)
        }
      } else {
        matchedVocab = pickBestCandidate(vocabs, undefined, true)
      }

      if (!matchedVocab) {
        pos = idx + 1
        continue
      }

      let blocked = false
      for (const s of spans) {
        if (s.start < end && s.end > idx && s.end - s.start >= form.length) {
          blocked = true
          break
        }
      }
      if (blocked) {
        pos = idx + 1
        continue
      }

      for (let k = spans.length - 1; k >= 0; k--) {
        const s = spans[k]
        if (s.start < end && s.end > idx) {
          spans.splice(k, 1)
        }
      }

      spans.push({ start: idx, end, surface: form, vocab: matchedVocab })
      pos = end
    }
  }

  spans.sort((a, b) => a.start - b.start)
  return spans
}

export const VOCAB_UNDERLINE_OFFSET_PX = 2.5
export const VOCAB_UNDERLINE_STROKE_PX = 1.5

export const VOCAB_OVERLAY_KEYS: Record<VocabHighlightKind, string> = {
  new: '__rinneread-vocab-new__',
  learning: '__rinneread-vocab-learning__',
  annotated: '__rinneread-vocab-annotated__',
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

    return {
      span,
      vocab: span.vocab,
      rect: matchedRect,
    }
  }

  return null
}

/**
 * Draws solid SVG underline rectangles offset cleanly away from base text glyphs:
 * - Horizontal (`horizontal-tb`): below each rect (`y = bottom + offsetPx`).
 * - Vertical RTL (`vertical-rl`): to the left of each rect (`x = left - offsetPx - strokeWidth`),
 *   opposite `<rt>` furigana on the right so underlines work reliably in vertical Japanese text.
 * - Vertical LTR (`vertical-lr`): to the right of each rect (`x = right + offsetPx`).
 */
export function drawVocabUnderlines(
  rects: DOMRectList | DOMRect[],
  options: {
    color: string
    writingMode?: string
    strokeWidth?: number
    offsetPx?: number
    ownerDoc?: Document
  }
): SVGElement {
  const {
    color,
    writingMode = 'horizontal-tb',
    strokeWidth = VOCAB_UNDERLINE_STROKE_PX,
    offsetPx = VOCAB_UNDERLINE_OFFSET_PX,
    ownerDoc = document,
  } = options
  const svgNs = 'http://www.w3.org/2000/svg'
  const g = ownerDoc.createElementNS(svgNs, 'g')
  g.setAttribute('fill', color)
  const radius = strokeWidth / 2
  const isVerticalRl = writingMode === 'vertical-rl' || writingMode === 'sideways-rl'
  const isVerticalLr = writingMode === 'vertical-lr' || writingMode === 'sideways-lr'

  for (const r of Array.from(rects)) {
    if (!Number.isFinite(r.width) || !Number.isFinite(r.height) || r.width <= 0 || r.height <= 0) {
      continue
    }
    const el = ownerDoc.createElementNS(svgNs, 'rect')
    if (isVerticalRl) {
      el.setAttribute('x', String(r.left - offsetPx - strokeWidth))
      el.setAttribute('y', String(r.top))
      el.setAttribute('width', String(strokeWidth))
      el.setAttribute('height', String(r.height))
    } else if (isVerticalLr) {
      el.setAttribute('x', String(r.right + offsetPx))
      el.setAttribute('y', String(r.top))
      el.setAttribute('width', String(strokeWidth))
      el.setAttribute('height', String(r.height))
    } else {
      el.setAttribute('x', String(r.left))
      el.setAttribute('y', String(r.bottom + offsetPx))
      el.setAttribute('width', String(r.width))
      el.setAttribute('height', String(strokeWidth))
    }
    el.setAttribute('rx', String(radius))
    g.append(el)
  }

  return g
}

function getWritingModeForRanges(doc: Document, ranges: readonly Range[]): string {
  const win = doc.defaultView
  if (!win?.getComputedStyle) return 'horizontal-tb'
  for (const range of ranges) {
    const el =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as Element)
        : range.startContainer.parentElement
    if (el?.isConnected) {
      const wm = win.getComputedStyle(el).writingMode
      if (wm) return wm
    }
  }
  const target = doc.body ?? doc.documentElement
  return target ? win.getComputedStyle(target).writingMode || 'horizontal-tb' : 'horizontal-tb'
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
 * Updates `ruby.rinneread-known` classes for `Hide Known` furigana in place and
 * renders solid status-colored Global Vocabulary underlines on Foliate's SVG
 * `Overlayer` (using intra-node base-text ranges, zero DOM mutation, and full
 * horizontal + vertical writing-mode support).
 */
export function applyGlobalVocabHighlights(
  doc: Document,
  segments: TextSegment[],
  markedSpans: MarkedVocabSpan[],
  vocabSource: VocabLookupSource,
  furiganaMode: FuriganaMode,
  overlayer?: FoliateOverlayer | null,
  vocabPalette: Record<VocabHighlightKind, VocabHighlightStyle> = VOCAB_HIGHLIGHT_STYLES
): void {
  const vocabIndex = ensureVocabIndex(vocabSource)

  // Mark native/auto <ruby> elements for Known words when hide_known is enabled
  const rubies = doc.body?.querySelectorAll('ruby') ?? []
  for (const ruby of rubies) {
    const isOverride = ruby.getAttribute('data-rinneread-override') === '1'
    const clone = ruby.cloneNode(true) as HTMLElement
    const rtText = Array.from(clone.querySelectorAll('rt'))
      .map((el) => el.textContent ?? '')
      .join('')
      .trim()
    clone.querySelectorAll('rt, rp').forEach((el) => el.remove())
    const base = (clone.textContent ?? '').trim()
    const autoLemma = ruby.getAttribute('data-rinneread-lemma')
    const entry =
      lookupVocabForForm(vocabIndex, base, rtText || undefined, false) ??
      (autoLemma ? lookupVocabForForm(vocabIndex, autoLemma, rtText || undefined, false) : null)
    if (!isOverride && furiganaMode === 'hide_known' && entry?.status === 'known') {
      ruby.classList.add('rinneread-known')
    } else {
      ruby.classList.remove('rinneread-known')
    }
  }

  if (!overlayer) return

  const buckets: Record<VocabHighlightKind, Range[]> = {
    new: [],
    learning: [],
    annotated: [],
  }

  for (const span of markedSpans) {
    const kind: VocabHighlightKind =
      span.vocab.customNote.trim().length > 0
        ? 'annotated'
        : span.vocab.status === 'new'
          ? 'new'
          : 'learning'

    const segRanges = offsetsToRanges(doc, segments, span.start, span.end)
    for (const { range } of segRanges) {
      buckets[kind].push(range)
    }
  }

  for (const kind of ['new', 'learning', 'annotated'] as const) {
    const key = VOCAB_OVERLAY_KEYS[kind]
    const ranges = buckets[kind]
    if (ranges.length === 0) {
      overlayer.remove(key)
      continue
    }

    const rangeSource: FoliateRangeLike = {
      getClientRects: () => {
        const out: DOMRect[] = []
        for (const range of ranges) {
          if (!range.startContainer.isConnected || !range.endContainer.isConnected) continue
          try {
            const list = range.getClientRects?.()
            if (!list) continue
            for (const rect of Array.from(list)) {
              if (rect.width > 0 && rect.height > 0) {
                out.push(rect)
              }
            }
          } catch {
            // Ignore detached or mutated ranges
          }
        }
        return out
      },
    }

    overlayer.add(key, rangeSource, (rects) =>
      drawVocabUnderlines(rects, {
        color: vocabPalette[kind].underlineColor,
        writingMode: getWritingModeForRanges(doc, ranges),
      })
    )
  }
}

interface RubyInjectionItem {
  localStart: number
  localEnd: number
  reading: string
  lemma?: string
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
  vocabSource: VocabLookupSource,
  furiganaMode: FuriganaMode,
  readingOverrides: readonly ReadingOverride[] = []
): void {
  const vocabIndex = ensureVocabIndex(vocabSource)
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

          const vocab = lookupVocabForForm(vocabIndex, tok.lemma, tok.reading, false)
          list.push({
            localStart,
            localEnd,
            reading: tok.reading,
            lemma: tok.lemma,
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
      const surface = raw.slice(item.localStart, item.localEnd)
      const ruby = doc.createElement('ruby')
      ruby.setAttribute('data-rinneread-auto', '1')
      if (item.isOverride) {
        ruby.setAttribute('data-rinneread-override', '1')
      } else if (item.lemma && item.lemma !== surface) {
        ruby.setAttribute('data-rinneread-lemma', item.lemma)
      }
      if (item.isKnown) {
        ruby.classList.add('rinneread-known')
      }
      ruby.appendChild(doc.createTextNode(surface))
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
