import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { backend } from '@/services/backend'
import { useToast } from './ToastContext'
import type { CreateNoteInput, Note, UpdateNoteInput } from '@/types/models'

export interface NotesContextValue {
  notes: Note[]
  createNote: (input: CreateNoteInput) => Promise<Note>
  updateNote: (input: UpdateNoteInput) => Promise<Note>
  deleteNote: (id: string) => Promise<void>
}

const NotesContext = createContext<NotesContextValue | null>(null)

export function NotesProvider({ children }: { children: ReactNode }) {
  const showToast = useToast()
  const [notes, setNotes] = useState<Note[]>([])

  useEffect(() => {
    let cancelled = false
    backend
      .listNotes()
      .then((list) => {
        if (!cancelled) setNotes(list)
      })
      .catch((err) => console.error('Failed to load notes:', err))
    return () => {
      cancelled = true
    }
  }, [])

  const createNote = useCallback(
    async (input: CreateNoteInput) => {
      const created = await backend.createNote(input)
      setNotes((prev) => [created, ...prev])
      showToast(`Saved note 「${created.highlightText.slice(0, 18)}」`)
      return created
    },
    [showToast]
  )

  const updateNote = useCallback(async (input: UpdateNoteInput) => {
    const updated = await backend.updateNote(input)
    setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)))
    return updated
  }, [])

  const deleteNote = useCallback(
    async (id: string) => {
      await backend.deleteNote(id)
      setNotes((prev) => prev.filter((n) => n.id !== id))
      showToast('Note deleted')
    },
    [showToast]
  )

  const value = useMemo<NotesContextValue>(
    () => ({ notes, createNote, updateNote, deleteNote }),
    [notes, createNote, updateNote, deleteNote]
  )

  return <NotesContext value={value}>{children}</NotesContext>
}

export function useNotes(): NotesContextValue {
  const ctx = use(NotesContext)
  if (!ctx) {
    throw new Error('useNotes must be used within NotesProvider')
  }
  return ctx
}
