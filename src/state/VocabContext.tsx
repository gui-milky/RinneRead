import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { backend } from '@/services/backend'
import { useToast } from './ToastContext'
import type { GlobalVocab, UpsertVocabInput } from '@/types/models'

export interface VocabContextValue {
  vocabList: GlobalVocab[]
  upsertVocab: (input: UpsertVocabInput) => Promise<GlobalVocab>
  deleteVocab: (id: string) => Promise<void>
}

const VocabContext = createContext<VocabContextValue | null>(null)

export function VocabProvider({ children }: { children: ReactNode }) {
  const showToast = useToast()
  const [vocabList, setVocabList] = useState<GlobalVocab[]>([])

  useEffect(() => {
    let cancelled = false
    backend
      .listVocab()
      .then((list) => {
        if (!cancelled) setVocabList(list)
      })
      .catch((err) => console.error('Failed to load vocabulary:', err))
    return () => {
      cancelled = true
    }
  }, [])

  const upsertVocab = useCallback(
    async (input: UpsertVocabInput) => {
      const saved = await backend.upsertVocab(input)
      setVocabList((prev) => {
        const exists = prev.some((v) => v.id === saved.id)
        return exists ? prev.map((v) => (v.id === saved.id ? saved : v)) : [saved, ...prev]
      })
      showToast(`Saved global word 「${saved.lemma}」`)
      return saved
    },
    [showToast]
  )

  const deleteVocab = useCallback(async (id: string) => {
    await backend.deleteVocab(id)
    setVocabList((prev) => prev.filter((v) => v.id !== id))
  }, [])

  const value = useMemo<VocabContextValue>(
    () => ({ vocabList, upsertVocab, deleteVocab }),
    [vocabList, upsertVocab, deleteVocab]
  )

  return <VocabContext value={value}>{children}</VocabContext>
}

export function useVocab(): VocabContextValue {
  const ctx = use(VocabContext)
  if (!ctx) {
    throw new Error('useVocab must be used within VocabProvider')
  }
  return ctx
}
