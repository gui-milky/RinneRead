import { BookOpen, Languages, StickyNote } from 'lucide-react'
import { useNavigation, type PrimaryTab } from '@/state/NavigationContext'
import { useLibrary } from '@/state/LibraryContext'
import { useNotes } from '@/state/NotesContext'
import { useVocab } from '@/state/VocabContext'

const TABS: Array<{ id: PrimaryTab; label: string; icon: typeof BookOpen }> = [
  { id: 'library', label: 'Library', icon: BookOpen },
  { id: 'notes', label: 'Notes', icon: StickyNote },
  { id: 'vocab', label: 'Vocabulary', icon: Languages },
]

export function SideNav() {
  const { workspace, setWorkspace } = useNavigation()
  const { books } = useLibrary()
  const { notes } = useNotes()
  const { vocabList } = useVocab()
  const booksCount = books.length
  const notesCount = notes.length
  const vocabCount = vocabList.length

  const counts: Record<PrimaryTab, number> = {
    library: booksCount,
    notes: notesCount,
    vocab: vocabCount,
  }

  return (
    <aside
      aria-label="Primary sections"
      className="w-56 shrink-0 py-4 px-3 flex flex-col gap-1 select-none"
      style={{
        backgroundColor: 'var(--bg-canvas)',
      }}
    >
      <nav className="flex flex-col gap-1">
        {TABS.map((tab) => {
          const Icon = tab.icon
          const active = workspace === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setWorkspace(tab.id)}
              className="w-full px-4 py-2.5 rounded-full text-sm font-medium flex items-center justify-between transition-colors cursor-pointer"
              style={{
                backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                color: active ? 'var(--accent-deep)' : 'var(--ink-secondary)',
              }}
            >
              <span className="flex items-center gap-3">
                <Icon className="w-4 h-4 shrink-0" />
                <span>{tab.label}</span>
              </span>
              <span
                className="text-xs tabular-nums"
                style={{
                  color: active ? 'var(--accent-deep)' : 'var(--ink-tertiary)',
                }}
              >
                {counts[tab.id]}
              </span>
            </button>
          )
        })}
      </nav>
    </aside>
  )
}
