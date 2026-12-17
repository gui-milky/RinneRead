import { BOOK_APPEARANCE_OVERRIDE_KEYS } from '@/theme/appearance'
import type {
  AppPreferences,
  Book,
  FuriganaMode,
  ReaderFlow,
  ReaderTheme,
  WritingMode,
} from '@/types/models'
export { DEFAULT_APP_PREFERENCES } from '@/theme/appearance'

export interface EffectiveBookAppearance {
  theme: ReaderTheme
  writingMode: WritingMode
  forceLtr: boolean
  forceVertical: boolean
  furiganaMode: FuriganaMode
  autoFurigana: boolean
  fontFamily: string
  fontSizePx: number
  lineHeight: number
  paragraphSpacingEm: number
  marginTopPx: number
  marginBottomPx: number
  marginHorizontalPx: number
  flow: ReaderFlow
}

/** Resolves the active writing mode from the user's choice or the book's native direction. */
export function resolveWritingMode(
  book: Pick<Book, 'originalDir' | 'forceLtr' | 'writingMode'>
): WritingMode {
  if (book.writingMode === 'horizontal' || book.writingMode === 'vertical') {
    return book.writingMode
  }
  if (book.forceLtr) {
    return 'horizontal'
  }
  return book.originalDir === 'rtl' ? 'vertical' : 'horizontal'
}

export function resolveBookAppearance(
  book: Book,
  defaults: Pick<
    AppPreferences,
    | 'theme'
    | 'fontFamily'
    | 'fontSizePx'
    | 'lineHeight'
    | 'paragraphSpacingEm'
    | 'marginTopPx'
    | 'marginBottomPx'
    | 'marginHorizontalPx'
    | 'flow'
  >
): EffectiveBookAppearance {
  const writingMode = resolveWritingMode(book)
  const forceLtr =
    writingMode === 'horizontal' && (book.writingMode === 'horizontal' || book.forceLtr)
  const forceVertical = writingMode === 'vertical' && book.originalDir !== 'rtl'

  return {
    theme: book.theme ?? defaults.theme,
    writingMode,
    forceLtr,
    forceVertical,
    furiganaMode: book.furiganaMode,
    autoFurigana: book.autoFurigana,
    fontFamily: book.fontFamily ?? defaults.fontFamily,
    fontSizePx: book.fontSizePx ?? defaults.fontSizePx,
    lineHeight: book.lineHeight ?? defaults.lineHeight,
    paragraphSpacingEm: book.paragraphSpacingEm ?? defaults.paragraphSpacingEm,
    marginTopPx: book.marginTopPx ?? defaults.marginTopPx,
    marginBottomPx: book.marginBottomPx ?? defaults.marginBottomPx,
    marginHorizontalPx: book.marginHorizontalPx ?? defaults.marginHorizontalPx,
    flow: book.flow ?? defaults.flow,
  }
}

export function hasBookAppearanceOverrides(book: Book): boolean {
  return BOOK_APPEARANCE_OVERRIDE_KEYS.some((key) => book[key] != null)
}
