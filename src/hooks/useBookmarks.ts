import { useCallback, useEffect, useState } from 'react'
import { backend } from '@/services/backend'
import {
  BOOKMARK_EXCERPT_MAX_CHARS,
  normalizeBookmarkTitle,
  sortBookmarksByCfi,
  truncateBookmarkExcerpt,
} from '@/engines/bookmarks'
import { useToast } from '@/state/ToastContext'
import type { Bookmark } from '@/types/models'

export interface AddBookmarkPayload {
  cfi: string
  title?: string | null
  excerpt?: string | null
  chapterTitle?: string | null
  progress: number
}

export function useBookmarks(bookHash: string | null) {
  const showToast = useToast()
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([])

  useEffect(() => {
    if (!bookHash) {
      setBookmarks([])
      return
    }
    let cancelled = false
    backend
      .listBookmarks(bookHash)
      .then((list) => {
        if (!cancelled) setBookmarks(sortBookmarksByCfi(list))
      })
      .catch((err) => console.error('Failed to load bookmarks:', err))
    return () => {
      cancelled = true
    }
  }, [bookHash])

  const createBookmark = useCallback(
    async (payload: AddBookmarkPayload): Promise<Bookmark | null> => {
      if (!bookHash || !payload.cfi) return null
      try {
        const created = await backend.createBookmark({
          bookHash,
          cfi: payload.cfi,
          title: normalizeBookmarkTitle(payload.title),
          excerpt: truncateBookmarkExcerpt(payload.excerpt, BOOKMARK_EXCERPT_MAX_CHARS),
          chapterTitle: payload.chapterTitle ?? null,
          progress: payload.progress,
        })
        const updated = await backend.listBookmarks(bookHash)
        setBookmarks(sortBookmarksByCfi(updated))
        showToast(created.title ? `Bookmarked: ${created.title}` : 'Bookmark added')
        return created
      } catch (err) {
        console.error('Failed to create bookmark:', err)
        showToast('Could not save bookmark')
        return null
      }
    },
    [bookHash, showToast]
  )

  const updateBookmark = useCallback(
    async (id: string, title: string | null): Promise<Bookmark | null> => {
      if (!bookHash) return null
      try {
        const saved = await backend.updateBookmark({
          id,
          title: normalizeBookmarkTitle(title),
        })
        const updated = await backend.listBookmarks(bookHash)
        setBookmarks(sortBookmarksByCfi(updated))
        showToast('Bookmark updated')
        return saved
      } catch (err) {
        console.error('Failed to update bookmark:', err)
        showToast('Could not update bookmark')
        return null
      }
    },
    [bookHash, showToast]
  )

  const deleteBookmark = useCallback(
    async (id: string): Promise<void> => {
      if (!bookHash) return
      try {
        await backend.deleteBookmark(id)
        const updated = await backend.listBookmarks(bookHash)
        setBookmarks(sortBookmarksByCfi(updated))
        showToast('Bookmark removed')
      } catch (err) {
        console.error('Failed to delete bookmark:', err)
        showToast('Could not remove bookmark')
      }
    },
    [bookHash, showToast]
  )

  return {
    bookmarks,
    createBookmark,
    updateBookmark,
    deleteBookmark,
  }
}
