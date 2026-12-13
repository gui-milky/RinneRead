import type { DictEntry } from '@/types/models'

export interface GroupedDictWord {
  key: string
  expression: string
  reading: string
  definitions: string[]
  tags: string[]
  matchedSurface: string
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
