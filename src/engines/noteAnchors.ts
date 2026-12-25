import { compare } from '@foliate/epubcfi.js'
import type { ResolvedNavigation } from '@foliate/view.js'
import { cleanRangeText, isPointInRect } from '@/engines/highlightLayer'
import type { Note } from '@/types/models'

export interface NoteHit {
  note: Note
  range: Range
}

function isRangeLike(target: unknown): target is Range {
  return Boolean(
    target &&
      typeof target === 'object' &&
      'startContainer' in target &&
      'endContainer' in target &&
      'getClientRects' in target
  )
}

function isElementLike(target: unknown): target is Element {
  return Boolean(
    target &&
      typeof target === 'object' &&
      'nodeType' in target &&
      (target as Node).nodeType === 1
  )
}

function isNewerNote(candidate: Note, current: Note): boolean {
  if (candidate.updatedAt !== current.updatedAt) {
    return candidate.updatedAt > current.updatedAt
  }
  return candidate.createdAt > current.createdAt
}

/**
 * Checks whether two EPUB CFI range strings point to the exact same passage.
 * Uses fast string equality first, then structural comparison via `epubcfi.compare`
 * (which checks both start and end boundaries and ignores element `[id]` assertions).
 */
export function areCfiRangesEqual(cfiA: string, cfiB: string): boolean {
  const a = cfiA.trim()
  const b = cfiB.trim()
  if (!a || !b) return false
  if (a === b) return true
  try {
    return compare(a, b) === 0
  } catch {
    return false
  }
}

/**
 * Finds the existing note whose `cfiRange` matches the exact given selection CFI.
 * If legacy duplicates exist at the exact same range, picks the most recently updated note.
 */
export function findNoteByCfi(
  notes: readonly Note[],
  cfiRange: string | null | undefined
): Note | null {
  if (!cfiRange || notes.length === 0) return null
  let matched: Note | null = null
  for (const note of notes) {
    if (!note.cfiRange) continue
    if (!areCfiRangesEqual(note.cfiRange, cfiRange)) continue
    if (!matched || isNewerNote(note, matched)) {
      matched = note
    }
  }
  return matched
}

/**
 * Resolves live DOM ranges for saved notes in the given chapter and finds the note
 * whose rendered client rects contain `(clientX, clientY)` (iframe coordinates).
 * When multiple notes overlap at the point, prefers the tightest span, then most recently updated.
 */
export function findNoteHitAtPoint(params: {
  doc: Document
  chapterIndex: number
  notes: readonly Note[]
  resolveCfi: (cfi: string) => ResolvedNavigation | null | undefined
  clientX: number
  clientY: number
  padding?: number
}): NoteHit | null {
  const { doc, chapterIndex, notes, resolveCfi, clientX, clientY, padding = 2 } = params
  if (notes.length === 0 || !doc.body) return null

  let best: { note: Note; range: Range; spanLength: number } | null = null

  for (const note of notes) {
    if (!note.cfiRange) continue

    let resolved: ResolvedNavigation | null | undefined
    try {
      resolved = resolveCfi(note.cfiRange)
    } catch {
      continue
    }
    if (!resolved || resolved.index !== chapterIndex || !resolved.anchor) continue

    let target: Range | Element | null
    try {
      target = resolved.anchor(doc)
    } catch {
      continue
    }
    if (!target) continue

    let range: Range
    if (isRangeLike(target)) {
      range = target
    } else if (isElementLike(target)) {
      try {
        range = doc.createRange()
        range.selectNodeContents(target)
      } catch {
        continue
      }
    } else {
      continue
    }

    if (range.collapsed) continue

    let rects: DOMRect[]
    try {
      rects = Array.from(range.getClientRects?.() ?? [])
    } catch {
      continue
    }

    const hit = rects.some((r) => isPointInRect(clientX, clientY, r, padding))
    if (!hit) continue

    const spanLength = cleanRangeText(range).length || note.highlightText.length || Number.MAX_SAFE_INTEGER

    if (
      !best ||
      spanLength < best.spanLength ||
      (spanLength === best.spanLength && isNewerNote(note, best.note))
    ) {
      best = { note, range, spanLength }
    }
  }

  return best ? { note: best.note, range: best.range } : null
}

/**
 * Replaces the iframe document's active text selection so it wraps cleanly
 * around the exact DOM range of the target note.
 */
export function selectNoteRangeInDocument(doc: Document, range: Range): boolean {
  const sel = doc.defaultView?.getSelection()
  if (!sel) return false
  try {
    sel.removeAllRanges()
    sel.addRange(range.cloneRange())
    return true
  } catch {
    return false
  }
}
