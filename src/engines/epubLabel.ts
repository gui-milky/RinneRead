import type { TocItem } from '@/types/models'

/**
 * Strips Unicode Object Replacement Characters (`U+FFFC`, commonly leaked by
 * Adobe InDesign EPUB TOC exports for anchored chapter ornaments) and BOM
 * markers (`U+FEFF`), then collapses ASCII whitespace and trims.
 */
export function sanitizeEpubLabel(raw: string | null | undefined): string {
  if (!raw) return ''
  return raw
    .replace(/[\uFFFC\uFEFF]+/g, '')
    .replace(/[\t\n\f\r ]+/g, ' ')
    .trim()
}

export function sanitizeTocItems(items: TocItem[] | undefined): TocItem[] {
  if (!items || items.length === 0) return []
  return items.map((item) => ({
    ...item,
    label: sanitizeEpubLabel(item.label),
    subitems: item.subitems ? sanitizeTocItems(item.subitems) : undefined,
  }))
}
