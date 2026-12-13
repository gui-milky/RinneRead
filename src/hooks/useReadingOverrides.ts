import { useCallback, useEffect, useState } from 'react'
import { backend } from '@/services/backend'
import { useToast } from '@/state/ToastContext'
import type { ReadingOverride } from '@/types/models'

export function useReadingOverrides(bookHash: string | null) {
  const showToast = useToast()
  const [readingOverrides, setReadingOverrides] = useState<ReadingOverride[]>([])

  useEffect(() => {
    if (!bookHash) {
      setReadingOverrides([])
      return
    }
    let cancelled = false
    backend
      .listReadingOverrides(bookHash)
      .then((list) => {
        if (!cancelled) setReadingOverrides(list)
      })
      .catch((err) => console.error('Failed to load reading overrides:', err))
    return () => {
      cancelled = true
    }
  }, [bookHash])

  const upsertReadingOverride = useCallback(
    async (surface: string, customReading: string) => {
      if (!bookHash) return
      await backend.upsertReadingOverride(bookHash, surface, customReading)
      const updated = await backend.listReadingOverrides(bookHash)
      setReadingOverrides(updated)
      showToast(`Pinned reading: ${surface} → ${customReading}`)
    },
    [bookHash, showToast]
  )

  const deleteReadingOverride = useCallback(
    async (surface: string) => {
      if (!bookHash) return
      await backend.deleteReadingOverride(bookHash, surface)
      const updated = await backend.listReadingOverrides(bookHash)
      setReadingOverrides(updated)
    },
    [bookHash]
  )

  return {
    readingOverrides,
    upsertReadingOverride,
    deleteReadingOverride,
  }
}
