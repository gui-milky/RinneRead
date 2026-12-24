import type { DictEntry, DictLookupResult, GlobalVocab, VocabLookupContext } from '@/types/models'
import { hasKanji, katakanaToHiragana } from '@/engines/highlightLayer'

export interface GroupedDictWord {
  key: string
  expression: string
  reading: string
  definitions: string[]
  tags: string[]
  matchedSurface: string
  matchedTerm: string
  deinflectionReasons: string[]
  dictionaries: string[]
}

/**
 * Combines flat dictionary entries returned by Rust into unified per-word groups
 * so all definitions render inside one dialogue box.
 */
export function groupDictEntries(entries: DictEntry[]): GroupedDictWord[] {
  const groups: GroupedDictWord[] = []
  const byKey = new Map<string, { group: GroupedDictWord; seenDefs: Set<string> }>()

  for (const entry of entries) {
    const key = `${entry.expression}::${entry.reading}`
    let bucket = byKey.get(key)

    if (!bucket) {
      const group: GroupedDictWord = {
        key,
        expression: entry.expression,
        reading: entry.reading,
        definitions: [],
        tags: [],
        matchedSurface: entry.matchedSurface,
        matchedTerm: entry.matchedTerm || entry.expression,
        deinflectionReasons: [...entry.deinflectionReasons],
        dictionaries: [],
      }
      bucket = { group, seenDefs: new Set<string>() }
      byKey.set(key, bucket)
      groups.push(group)
    }

    const { group, seenDefs } = bucket

    for (const def of entry.definitions) {
      const norm = def.trim().toLowerCase()
      if (norm && !seenDefs.has(norm)) {
        seenDefs.add(norm)
        group.definitions.push(def.trim())
      }
    }

    for (const tag of entry.tags) {
      const trimmedTag = tag.trim()
      if (trimmedTag && !group.tags.includes(trimmedTag)) {
        group.tags.push(trimmedTag)
      }
    }

    if (group.deinflectionReasons.length === 0 && entry.deinflectionReasons.length > 0) {
      group.deinflectionReasons = [...entry.deinflectionReasons]
    }

    if (entry.dictionaryTitle && !group.dictionaries.includes(entry.dictionaryTitle)) {
      group.dictionaries.push(entry.dictionaryTitle)
    }
  }

  return groups
}

export interface VocabSaveTarget {
  lemma: string
  reading: string
  surfaceForms: string[]
  glossSummary: string
}

function dedupeSurfaceForms(lemma: string, candidates: Array<string | undefined | null>): string[] {
  const out: string[] = []
  const seen = new Set<string>([lemma])
  for (const raw of candidates) {
    const trimmed = raw?.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

/**
 * Determines the exact page-script base form for a matched dictionary group.
 * - For non-inflected katakana/kana or variant matches (e.g. `ウサギ` -> `うさぎ`),
 *   preserves the exact page script (`ウサギ`).
 * - For inflected forms (e.g. `うなずいた` -> `うなずく`), returns the deinflected
 *   page-script lemma (`うなずく`).
 */
export function resolvePageLemmaForGroup(group: GroupedDictWord): string {
  const matchedSurface = group.matchedSurface.trim()
  const matchedTerm = group.matchedTerm.trim()

  if (
    group.deinflectionReasons.length === 0 &&
    matchedSurface &&
    (matchedSurface === matchedTerm || katakanaToHiragana(matchedSurface) === matchedTerm)
  ) {
    return matchedSurface
  }
  return matchedTerm || matchedSurface || group.expression
}

/**
 * Checks whether an explicit user text selection was only partially matched
 * by the dictionary's prefix scanner (e.g. selected `小鳥遊`, matched `小鳥`).
 */
export function isPartialSelectionMatch(
  lookup: DictLookupResult | null,
  isExplicitSelection: boolean
): boolean {
  if (!isExplicitSelection || !lookup) return false
  const raw = lookup.query.trim()
  if (!raw || lookup.matchedLength <= 0) return false
  return lookup.matchedLength < Array.from(raw).length
}

/**
 * Finds an existing saved GlobalVocab entry matching a dictionary group via
 * its lemma, reading, or linked surfaceForms.
 */
export function findMatchingVocabForGroup(
  vocabList: readonly GlobalVocab[],
  group: GroupedDictWord
): GlobalVocab | null {
  const pageLemma = resolvePageLemmaForGroup(group)
  const groupReading = katakanaToHiragana(group.reading || group.expression)
  const formsToCheck = new Set<string>([
    pageLemma,
    group.expression,
    group.matchedTerm,
    katakanaToHiragana(pageLemma),
  ])

  const matchesForms = (v: GlobalVocab): boolean => {
    if (formsToCheck.has(v.lemma) || formsToCheck.has(katakanaToHiragana(v.lemma))) {
      return true
    }
    return (v.surfaceForms ?? []).some(
      (f) => formsToCheck.has(f) || formsToCheck.has(katakanaToHiragana(f))
    )
  }

  // 1. Exact reading + form match (handles homographs cleanly)
  const exactReadingMatch = vocabList.find(
    (v) => v.reading === groupReading && matchesForms(v)
  )
  if (exactReadingMatch) return exactReadingMatch

  // 2. Direct pageLemma or expression lemma match
  const lemmaMatch = vocabList.find(
    (v) => v.lemma === pageLemma || v.lemma === group.expression
  )
  if (lemmaMatch) return lemmaMatch

  // 3. Linked surfaceForms match
  const surfaceMatch = vocabList.find(
    (v) =>
      (v.surfaceForms ?? []).includes(pageLemma) ||
      (v.surfaceForms ?? []).includes(group.expression)
  )
  return surfaceMatch ?? null
}

/**
 * Resolves the canonical save payload (Option A: page-script-first) when saving a word
 * from the DictionaryPopover:
 * - Unlisted word or user explicitly saving the raw selection -> saves the exact selection.
 * - Matched dictionary entry -> saves the page's deinflected script as `lemma` (e.g. `ちょっと`,
 *   `うなずく`, `ウサギ`, `気づく`) and links JMdict's kanji `expression` (`一寸`, `頷く`, `兎`,
 *   `気付く`) in `surfaceForms` so both page-script and kanji occurrences highlight.
 * - If an existing vocab row already tracks this word (via lemma or surfaceForms), updates that
 *   row and merges the new page form into `surfaceForms` to avoid duplicate entries.
 */
export function resolveVocabSaveTarget(params: {
  lookup: DictLookupResult | null
  activeGroup: GroupedDictWord | null
  existingVocab: GlobalVocab | null
  preferRawSelection?: boolean
}): VocabSaveTarget | null {
  const { lookup, activeGroup, existingVocab, preferRawSelection = false } = params
  const rawQuery = lookup?.query?.trim() ?? ''

  if (preferRawSelection || !activeGroup) {
    if (existingVocab && (!preferRawSelection || existingVocab.lemma === rawQuery)) {
      return {
        lemma: existingVocab.lemma,
        reading: existingVocab.reading || katakanaToHiragana(existingVocab.lemma),
        surfaceForms: dedupeSurfaceForms(existingVocab.lemma, [
          ...(existingVocab.surfaceForms ?? []),
          rawQuery && rawQuery !== existingVocab.lemma ? rawQuery : null,
        ]),
        glossSummary: existingVocab.glossSummary,
      }
    }
    if (!rawQuery) return null
    return {
      lemma: rawQuery,
      reading: katakanaToHiragana(rawQuery),
      surfaceForms: [],
      glossSummary: '',
    }
  }

  const pageLemma = resolvePageLemmaForGroup(activeGroup)
  const dictReading = katakanaToHiragana(activeGroup.reading || activeGroup.expression)
  const glossSummary = activeGroup.definitions.slice(0, 2).join('; ')

  // If this word already exists in global_vocab (e.g. previously saved in Kanji, now viewed in Hiragana),
  // update that existing row and link the newly encountered page form in surfaceForms.
  if (existingVocab) {
    return {
      lemma: existingVocab.lemma,
      reading: existingVocab.reading || dictReading,
      surfaceForms: dedupeSurfaceForms(existingVocab.lemma, [
        ...(existingVocab.surfaceForms ?? []),
        pageLemma,
        activeGroup.expression,
        activeGroup.matchedTerm,
      ]),
      glossSummary: glossSummary || existingVocab.glossSummary,
    }
  }

  // Option A (page-script-first):
  // - If the page form is kana-only (e.g. ちょっと, うなずく, きれい, ウサギ) or an alternate
  //   kanji/okurigana spelling (e.g. 気づく vs 気付く), save the page form as lemma and link
  //   JMdict's expression in surfaceForms so both forms highlight everywhere.
  const usePageLemma =
    pageLemma.length > 0 &&
    (!hasKanji(pageLemma) || pageLemma !== activeGroup.expression)

  const lemma = usePageLemma ? pageLemma : activeGroup.expression
  const surfaceForms = dedupeSurfaceForms(lemma, [
    activeGroup.expression,
    pageLemma,
    activeGroup.matchedTerm,
  ])

  return {
    lemma,
    reading: dictReading || katakanaToHiragana(lemma),
    surfaceForms,
    glossSummary,
  }
}

/**
 * Finds the first non-empty candidate substring inside `sentence`, preserving
 * caller priority order (e.g., exact inflected `contextSurface`, then `lemma`,
 * then `surfaceForms` sorted longest-first).
 */
export function findContextMatchRange(
  sentence: string,
  candidates: Array<string | null | undefined>
): { start: number; end: number } | null {
  if (!sentence) return null
  for (const raw of candidates) {
    const candidate = raw?.trim()
    if (!candidate) continue
    const idx = sentence.indexOf(candidate)
    if (idx >= 0) {
      return { start: idx, end: idx + candidate.length }
    }
  }
  return null
}

/**
 * Picks the exact surface form that appeared in the reading sentence so
 * `Shift + Hover` stores the matched dictionary surface (e.g. `木漏れ日`)
 * instead of the raw 16-character hover slice.
 */
export function resolveContextSurface(params: {
  activeGroup: GroupedDictWord | null
  preferRawSelection: boolean
  lookupContext?: VocabLookupContext | null
  rawQuery: string
}): string {
  const { activeGroup, preferRawSelection, lookupContext, rawQuery } = params
  if (activeGroup && !preferRawSelection) {
    return (
      activeGroup.matchedSurface.trim() ||
      lookupContext?.surface.trim() ||
      rawQuery.trim()
    )
  }
  return lookupContext?.surface.trim() || rawQuery.trim()
}

/**
 * Parses a JMdict cross-reference definition like `"⟶ よじ登る"`, `"→ 行く (ゆく)"`,
 * `"⟶ 鍼医 （ はりい ）"`, or `"→ 攀じ登る【よじのぼる】"` into a clickable lookup
 * target and display label.
 */
export function parseCrossReferenceDefinition(
  definition: string
): { target: string; label: string } | null {
  const trimmed = definition.trim()
  const match = /^[⟶→⇒➔➜➞]\s*/.exec(trimmed)
  if (!match) return null
  const rest = trimmed.slice(match[0].length).trim()
  if (!rest) return null

  const pairs: Array<[string, string]> = [
    ['(', ')'],
    ['（', '）'],
    ['【', '】'],
  ]
  for (const [open, close] of pairs) {
    if (rest.endsWith(close)) {
      const openIdx = rest.lastIndexOf(open)
      if (openIdx > 0) {
        const prefix = rest.slice(0, openIdx).trim()
        if (prefix) {
          return { target: prefix, label: trimmed }
        }
      }
    }
  }

  return { target: rest, label: trimmed }
}
