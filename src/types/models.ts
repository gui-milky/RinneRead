export type FuriganaMode = 'show' | 'hide' | 'hover' | 'hide_known'
export type NoteColor = 'sakura' | 'matcha' | 'wisteria' | 'honey' | 'sky'
export type VocabStatus = 'new' | 'learning' | 'known' | 'ignored'
export type ReaderTheme = 'sepia' | 'paper' | 'dark'
export type ReaderFlow = 'paginated' | 'scrolled'
export type WritingMode = 'horizontal' | 'vertical'
export type AccentColor = NoteColor

export interface AppPreferences {
  theme: ReaderTheme
  accentColor: AccentColor
  fontFamily: string
  fontSizePx: number
  lineHeight: number
  paragraphSpacingEm: number
  marginTopPx: number
  marginBottomPx: number
  marginHorizontalPx: number
  flow: ReaderFlow
  hoverLookupEnabled: boolean
  updatedAt: number
}

export interface AppPreferencesUpdate {
  theme?: ReaderTheme
  accentColor?: AccentColor
  fontFamily?: string
  fontSizePx?: number
  lineHeight?: number
  paragraphSpacingEm?: number
  marginTopPx?: number
  marginBottomPx?: number
  marginHorizontalPx?: number
  flow?: ReaderFlow
  hoverLookupEnabled?: boolean
}

export interface Book {
  bookHash: string
  title: string
  author: string
  coverDataUrl: string | null
  filePath: string
  originalDir: string
  forceLtr: boolean
  writingMode?: WritingMode | null
  furiganaMode: FuriganaMode
  autoFurigana: boolean
  lastCfi: string | null
  progress: number
  lastChapter: string | null
  theme?: ReaderTheme | null
  fontFamily?: string | null
  fontSizePx?: number | null
  lineHeight?: number | null
  paragraphSpacingEm?: number | null
  marginTopPx?: number | null
  marginBottomPx?: number | null
  marginHorizontalPx?: number | null
  flow?: ReaderFlow | null
  readingTimeMs?: number
  addedAt: number
  updatedAt: number
}

export interface BookSettingsUpdate {
  bookHash: string
  forceLtr?: boolean
  writingMode?: WritingMode
  furiganaMode?: FuriganaMode
  autoFurigana?: boolean
  theme?: ReaderTheme
  fontFamily?: string
  fontSizePx?: number
  lineHeight?: number
  paragraphSpacingEm?: number
  marginTopPx?: number
  marginBottomPx?: number
  marginHorizontalPx?: number
  flow?: ReaderFlow
  resetAppearance?: boolean
}

export interface ReadingProgressUpdate {
  bookHash: string
  lastCfi: string
  progress: number
  lastChapter?: string
  readingTimeDeltaMs?: number
}

export interface Note {
  id: string
  bookHash: string
  bookTitle: string | null
  cfiRange: string
  chapterTitle: string | null
  /** Exact selected text — displayed as the Note Card Title (and ONLY thing shown in grid preview). */
  highlightText: string
  /** Surrounding Japanese sentence — displayed directly underneath the Title in the grey line. */
  quotedLine: string
  /** Personal commentary / grammar explanation. */
  noteBody: string
  color: NoteColor
  tags: string[]
  createdAt: number
  updatedAt: number
}

export interface CreateNoteInput {
  bookHash: string
  cfiRange: string
  chapterTitle?: string | null
  highlightText: string
  quotedLine: string
  noteBody: string
  color: NoteColor
  tags: string[]
}

export interface UpdateNoteInput {
  id: string
  highlightText?: string
  quotedLine?: string
  noteBody?: string
  color?: NoteColor
  tags?: string[]
}

export interface GlobalVocab {
  id: string
  lemma: string
  reading: string
  status: VocabStatus
  customNote: string
  glossSummary: string
  surfaceForms: string[]
  contextSentence: string
  contextSurface: string
  bookHash: string | null
  bookTitle: string | null
  chapterTitle: string | null
  cfiRange: string | null
  encounterCount: number
  createdAt: number
  updatedAt: number
}

export interface UpsertVocabInput {
  lemma: string
  reading: string
  status: VocabStatus
  customNote: string
  glossSummary: string
  surfaceForms?: string[]
  contextSentence?: string
  contextSurface?: string
  bookHash?: string | null
  chapterTitle?: string | null
  cfiRange?: string | null
  replaceContext?: boolean
}

export interface VocabLookupContext {
  sentence: string
  surface: string
  bookHash: string | null
  bookTitle: string | null
  chapterTitle: string | null
  cfiRange: string | null
}

export interface ReadingOverride {
  bookHash: string
  surface: string
  customReading: string
  updatedAt: number
}

export interface Bookmark {
  id: string
  bookHash: string
  cfi: string
  title: string | null
  excerpt: string | null
  chapterTitle: string | null
  progress: number
  createdAt: number
  updatedAt: number
}

export interface CreateBookmarkInput {
  bookHash: string
  cfi: string
  title?: string | null
  excerpt?: string | null
  chapterTitle?: string | null
  progress: number
}

export interface UpdateBookmarkInput {
  id: string
  title: string | null
}

export interface JpToken {
  start: number
  end: number
  surface: string
  lemma: string
  reading: string
  pos: string
  hasKanji: boolean
}

export interface ManagedDictionaryStatus {
  packId: string
  name: string
  description: string
  installed: boolean
  revision: string | null
  releaseTag: string | null
  latestReleaseTag: string | null
  updateAvailable: boolean
  termCount: number
  updatedAt: number | null
}

export interface DictDownloadProgress {
  packId: string
  stage: 'downloading' | 'indexing' | 'done' | 'error'
  downloadedBytes: number
  totalBytes: number | null
  indexedTerms: number
}

export interface DictEntry {
  id: number
  dictionaryTitle: string
  expression: string
  reading: string
  rules: string
  score: number
  definitions: string[]
  tags: string[]
  matchedSurface: string
  matchedTerm: string
  deinflectionReasons: string[]
}

export interface DictLookupResult {
  query: string
  matchedLength: number
  entries: DictEntry[]
  globalVocab: GlobalVocab | null
}

export interface NlpStatus {
  vibratoLoaded: boolean
  dictionaryCount: number
  totalTerms: number
}

export interface TocItem {
  label: string
  href: string
  subitems?: TocItem[]
}

export interface ActiveSelection {
  text: string
  sentence: string
  cfi: string
  chapterTitle: string | null
  rect: { top: number; left: number; bottom: number; right: number }
}
