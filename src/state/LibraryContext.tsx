import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { backend } from '@/services/backend'
import { useToast } from './ToastContext'
import type { Book, BookSettingsUpdate, ReadingProgressUpdate } from '@/types/models'

export interface LibraryContextValue {
  books: Book[]
  importBook: () => Promise<void>
  updateBookSettings: (input: BookSettingsUpdate) => Promise<void>
  recordReadingProgress: (input: ReadingProgressUpdate) => Promise<void>
  deleteBook: (bookHash: string) => Promise<void>
}

const LibraryContext = createContext<LibraryContextValue | null>(null)

export function LibraryProvider({ children }: { children: ReactNode }) {
  const showToast = useToast()
  const [books, setBooks] = useState<Book[]>([])

  useEffect(() => {
    let cancelled = false
    backend
      .listBooks()
      .then((list) => {
        if (!cancelled) setBooks(list)
      })
      .catch((err) => console.error('Failed to load books:', err))
    return () => {
      cancelled = true
    }
  }, [])

  const importBook = useCallback(async () => {
    try {
      const book = await backend.pickAndImportBook()
      if (!book) return
      const nextBooks = await backend.listBooks()
      setBooks(nextBooks)
      showToast(`Imported 「${book.title}」`)
    } catch (err) {
      showToast(`Import failed: ${String(err)}`)
    }
  }, [showToast])

  const updateBookSettings = useCallback(async (input: BookSettingsUpdate) => {
    const updated = await backend.updateBookSettings(input)
    setBooks((prev) => prev.map((b) => (b.bookHash === updated.bookHash ? updated : b)))
  }, [])

  const recordReadingProgress = useCallback(async (input: ReadingProgressUpdate) => {
    const now = Date.now()
    setBooks((prev) =>
      prev.map((b) =>
        b.bookHash === input.bookHash
          ? {
              ...b,
              lastCfi: input.lastCfi,
              progress: input.progress,
              lastChapter: input.lastChapter ?? b.lastChapter,
              readingTimeMs:
                (b.readingTimeMs ?? 0) + Math.max(0, input.readingTimeDeltaMs ?? 0),
              updatedAt: now,
            }
          : b
      )
    )
    try {
      const updated = await backend.updateReadingProgress(input)
      if (updated) {
        setBooks((prev) =>
          prev.map((b) =>
            b.bookHash === updated.bookHash && b.updatedAt <= Math.max(updated.updatedAt, now)
              ? updated
              : b
          )
        )
      }
    } catch (err) {
      console.error('Failed to persist reading progress:', err)
    }
  }, [])

  const deleteBook = useCallback(
    async (bookHash: string) => {
      await backend.deleteBook(bookHash)
      setBooks((prev) => prev.filter((b) => b.bookHash !== bookHash))
      showToast('Removed book from library')
    },
    [showToast]
  )

  const value = useMemo<LibraryContextValue>(
    () => ({
      books,
      importBook,
      updateBookSettings,
      recordReadingProgress,
      deleteBook,
    }),
    [books, importBook, updateBookSettings, recordReadingProgress, deleteBook]
  )

  return <LibraryContext value={value}>{children}</LibraryContext>
}

export function useLibrary(): LibraryContextValue {
  const ctx = use(LibraryContext)
  if (!ctx) {
    throw new Error('useLibrary must be used within LibraryProvider')
  }
  return ctx
}
