import { useCallback, useEffect, useMemo, useRef } from 'react'
import {
  hasBookAppearanceOverrides,
  resolveBookAppearance,
  type EffectiveBookAppearance,
} from '@/engines/bookAppearance'
import {
  createReadingSessionTracker,
  type ProgressCommit,
  type ReadingLocation,
} from '@/engines/readingSessionTracker'
import { useLibrary } from '@/state/LibraryContext'
import { usePreferences } from '@/state/PreferencesContext'
import type {
  Book,
  BookSettingsUpdate,
  FuriganaMode,
  ReaderFlow,
  ReaderTheme,
  WritingMode,
} from '@/types/models'

const SAVE_DWELL_THRESHOLD_MS = 2000
const HEARTBEAT_INTERVAL_MS = 500

export interface BookReaderSession {
  appearance: EffectiveBookAppearance | null
  hasAppearanceOverrides: boolean
  preferencesHydrated: boolean
  beginRestore: (savedCfi: string | null) => void
  finishRestore: (landedCfi?: string | null) => void
  handleRelocate: (loc: ReadingLocation) => void
  flushProgress: () => void
  getRestoreTargetCfi: (bookHash: string, savedCfi: string | null) => string | null
  updateBookAppearance: (patch: Omit<BookSettingsUpdate, 'bookHash'>) => void
  setBookTheme: (theme: ReaderTheme) => void
  setBookWritingMode: (writingMode: WritingMode) => void
  setBookForceLtr: (forceLtr: boolean) => void
  setBookFuriganaMode: (furiganaMode: FuriganaMode) => void
  setBookAutoFurigana: (autoFurigana: boolean) => void
  setBookFontFamily: (fontFamily: string) => void
  setBookFontSizePx: (fontSizePx: number) => void
  setBookLineHeight: (lineHeight: number) => void
  setBookFlow: (flow: ReaderFlow) => void
  resetBookAppearance: () => void
}

/**
 * Unified reading-session facade that encapsulates resolved per-book appearance
 * (Theme, RTL/LTR, Font, Size, Line Height, Flow, Furigana) and cumulative dwell-timer
 * progress persistence into LibraryContext + SQLite.
 */
export function useBookReaderSession(activeBook: Book | null): BookReaderSession {
  const prefs = usePreferences()
  const { updateBookSettings, recordReadingProgress } = useLibrary()

  const appearance = useMemo(
    () => (activeBook ? resolveBookAppearance(activeBook, prefs) : null),
    [activeBook, prefs]
  )

  const hasAppearanceOverrides = useMemo(
    () => (activeBook ? hasBookAppearanceOverrides(activeBook) : false),
    [activeBook]
  )

  const activeBookHashRef = useRef<string | null>(activeBook?.bookHash ?? null)
  activeBookHashRef.current = activeBook?.bookHash ?? null

  const liveCfiByBookRef = useRef<{ bookHash: string; cfi: string } | null>(null)
  const trackerRef = useRef(
    createReadingSessionTracker({ saveThresholdMs: SAVE_DWELL_THRESHOLD_MS })
  )

  const commitProgress = useCallback(
    (bookHash: string | null, commit: ProgressCommit | null) => {
      if (!bookHash || !commit) return
      recordReadingProgress({
        bookHash,
        lastCfi: commit.lastCfi,
        progress: commit.progress,
        lastChapter: commit.lastChapter ?? undefined,
        readingTimeDeltaMs: commit.readingTimeDeltaMs,
      })
    },
    [recordReadingProgress]
  )

  const flushProgress = useCallback(() => {
    commitProgress(activeBookHashRef.current, trackerRef.current.flush())
  }, [commitProgress])

  // Sync <html data-theme> to active book's resolved theme while in the Reader
  useEffect(() => {
    const themeToApply = appearance?.theme ?? prefs.theme
    document.documentElement.setAttribute('data-theme', themeToApply)
    return () => {
      document.documentElement.setAttribute('data-theme', prefs.theme)
    }
  }, [appearance?.theme, prefs.theme])

  // Heartbeat + visibility/pagehide lifecycle for cumulative reading timer
  useEffect(() => {
    if (!activeBook?.bookHash) return
    const bookHash = activeBook.bookHash
    const tracker = trackerRef.current
    tracker.setVisible(!document.hidden)

    const timer = window.setInterval(() => {
      commitProgress(bookHash, tracker.tick())
    }, HEARTBEAT_INTERVAL_MS)

    const onVisibilityChange = () => {
      if (document.hidden) {
        commitProgress(bookHash, tracker.flush())
        tracker.setVisible(false)
      } else {
        tracker.setVisible(true)
      }
    }

    const onPageHide = () => {
      commitProgress(bookHash, tracker.flush())
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('beforeunload', onPageHide)

    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('beforeunload', onPageHide)
      commitProgress(bookHash, tracker.flush())
    }
  }, [activeBook?.bookHash, commitProgress])

  const beginRestore = useCallback((savedCfi: string | null) => {
    trackerRef.current.beginRestore(savedCfi)
  }, [])

  const finishRestore = useCallback((landedCfi?: string | null) => {
    trackerRef.current.finishRestore(landedCfi)
    const hash = activeBookHashRef.current
    if (hash && landedCfi) {
      liveCfiByBookRef.current = { bookHash: hash, cfi: landedCfi }
    }
  }, [])

  const handleRelocate = useCallback((loc: ReadingLocation) => {
    const hash = activeBookHashRef.current
    if (hash && loc.cfi) {
      liveCfiByBookRef.current = { bookHash: hash, cfi: loc.cfi }
    }
    trackerRef.current.onRelocate(loc)
  }, [])

  const getRestoreTargetCfi = useCallback(
    (bookHash: string, savedCfi: string | null): string | null => {
      if (liveCfiByBookRef.current?.bookHash === bookHash) {
        return liveCfiByBookRef.current.cfi
      }
      return savedCfi
    },
    []
  )

  const mutateBook = useCallback(
    (patch: Omit<BookSettingsUpdate, 'bookHash'>) => {
      const hash = activeBookHashRef.current
      if (!hash) return
      trackerRef.current.markAppearanceReflow()
      updateBookSettings({ bookHash: hash, ...patch }).catch((err) =>
        console.error('Failed to update book appearance:', err)
      )
    },
    [updateBookSettings]
  )

  return {
    appearance,
    hasAppearanceOverrides,
    preferencesHydrated: prefs.hydrated,
    beginRestore,
    finishRestore,
    handleRelocate,
    flushProgress,
    getRestoreTargetCfi,
    updateBookAppearance: mutateBook,
    setBookTheme: useCallback((theme: ReaderTheme) => mutateBook({ theme }), [mutateBook]),
    setBookWritingMode: useCallback(
      (writingMode: WritingMode) =>
        mutateBook({ writingMode, forceLtr: writingMode === 'horizontal' }),
      [mutateBook]
    ),
    setBookForceLtr: useCallback(
      (forceLtr: boolean) =>
        mutateBook({ forceLtr, writingMode: forceLtr ? 'horizontal' : 'vertical' }),
      [mutateBook]
    ),
    setBookFuriganaMode: useCallback(
      (furiganaMode: FuriganaMode) => mutateBook({ furiganaMode }),
      [mutateBook]
    ),
    setBookAutoFurigana: useCallback(
      (autoFurigana: boolean) => mutateBook({ autoFurigana }),
      [mutateBook]
    ),
    setBookFontFamily: useCallback(
      (fontFamily: string) => mutateBook({ fontFamily }),
      [mutateBook]
    ),
    setBookFontSizePx: useCallback(
      (fontSizePx: number) => mutateBook({ fontSizePx }),
      [mutateBook]
    ),
    setBookLineHeight: useCallback(
      (lineHeight: number) => mutateBook({ lineHeight }),
      [mutateBook]
    ),
    setBookFlow: useCallback((flow: ReaderFlow) => mutateBook({ flow }), [mutateBook]),
    resetBookAppearance: useCallback(
      () => mutateBook({ resetAppearance: true }),
      [mutateBook]
    ),
  }
}
