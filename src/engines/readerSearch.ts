export interface SearchResultItem {
  cfi: string
  pre: string
  match: string
  post: string
  chapter: string
}

export interface SearchResultSection {
  key: string
  label: string
  items: Array<{ item: SearchResultItem; flatIndex: number }>
}

/**
 * Groups consecutive search results sharing the same chapter/section label
 * while preserving each result's original flat reading-order index.
 */
export function groupSearchResultsBySection(
  results: SearchResultItem[],
  fallbackLabel = 'Untitled Section'
): SearchResultSection[] {
  const sections: SearchResultSection[] = []
  for (let i = 0; i < results.length; i += 1) {
    const item = results[i]
    const label = item.chapter.trim() || fallbackLabel
    const prev = sections[sections.length - 1]
    if (prev && prev.label === label) {
      prev.items.push({ item, flatIndex: i })
    } else {
      sections.push({
        key: `${sections.length}:${label}`,
        label,
        items: [{ item, flatIndex: i }],
      })
    }
  }
  return sections
}

/**
 * Returns the next search match index, wrapping from the last match back to 0.
 * When no match is active yet (currentIndex < 0 or out of bounds), starts at 0.
 */
export function getNextSearchIndex(currentIndex: number, total: number): number {
  if (total <= 0) return -1
  if (currentIndex < 0 || currentIndex >= total) return 0
  return (currentIndex + 1) % total
}

/**
 * Returns the previous search match index, wrapping from 0 back to total - 1.
 * When no match is active yet (currentIndex < 0 or out of bounds), starts at total - 1.
 */
export function getPrevSearchIndex(currentIndex: number, total: number): number {
  if (total <= 0) return -1
  if (currentIndex < 0 || currentIndex >= total) return total - 1
  return (currentIndex - 1 + total) % total
}
