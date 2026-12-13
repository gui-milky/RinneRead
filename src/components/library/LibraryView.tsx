import { useEffect, useMemo, useState } from 'react'
import { BookOpen, LayoutGrid, List, MoreVertical, Plus, Trash2, ArrowLeftRight } from 'lucide-react'
import { useLibrary } from '@/state/LibraryContext'
import { useNotes } from '@/state/NotesContext'
import { useGlobalSearch, useNavigation } from '@/state/NavigationContext'
import { resolveWritingMode } from '@/engines/bookAppearance'

type SortKey = 'recent' | 'title' | 'progress'
type ProgressFilter = 'all' | 'reading' | 'unread'
type LayoutMode = 'grid' | 'list'

export function LibraryView() {
  const { books, importBook, updateBookSettings, deleteBook } = useLibrary()
  const { notes } = useNotes()
  const { openBook } = useNavigation()
  const { globalSearchQuery } = useGlobalSearch()

  const [sortBy, setSortBy] = useState<SortKey>('recent')
  const [progressFilter, setProgressFilter] = useState<ProgressFilter>('all')
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('grid')
  const [openMenuHash, setOpenMenuHash] = useState<string | null>(null)

  const noteCountByBook = useMemo(() => {
    const map = new Map<string, number>()
    for (const n of notes) {
      map.set(n.bookHash, (map.get(n.bookHash) ?? 0) + 1)
    }
    return map
  }, [notes])

  const filteredBooks = useMemo(() => {
    const q = globalSearchQuery.trim().toLowerCase()
    const list = books.filter((b) => {
      if (progressFilter === 'reading' && b.progress <= 0) return false
      if (progressFilter === 'unread' && b.progress > 0) return false
      if (!q) return true
      return (
        b.title.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q)
      )
    })

    return [...list].sort((a, b) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title, 'ja')
      if (sortBy === 'progress') return b.progress - a.progress
      return b.updatedAt - a.updatedAt
    })
  }, [books, globalSearchQuery, progressFilter, sortBy])

  // Dismiss overflow menu on outside click or Escape
  useEffect(() => {
    if (!openMenuHash) return
    const onPointerDown = () => setOpenMenuHash(null)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuHash(null)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [openMenuHash])

  return (
    <main className="flex-1 overflow-y-auto px-page-x py-page-y pb-24 relative">
      <div className="max-w-6xl mx-auto">
        {/* Clean Google Play Books Header + Compact Filter Pills */}
        <div className="mb-6 space-y-3">
          <h1 className="font-jp-serif text-2xl font-semibold tracking-tight">Library</h1>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Sort books"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                className="px-3.5 py-1.5 rounded-full text-xs font-medium border cursor-pointer outline-none"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--ink-primary)',
                }}
              >
                <option value="recent">Recent</option>
                <option value="title">Title</option>
                <option value="progress">Progress</option>
              </select>

              <select
                aria-label="Filter by reading progress"
                value={progressFilter}
                onChange={(e) => setProgressFilter(e.target.value as ProgressFilter)}
                className="px-3.5 py-1.5 rounded-full text-xs font-medium border cursor-pointer outline-none"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--ink-primary)',
                }}
              >
                <option value="all">All Books</option>
                <option value="reading">In Progress</option>
                <option value="unread">Not Started</option>
              </select>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setLayoutMode('grid')}
                title="Grid view"
                aria-label="Grid view"
                className="p-2 rounded-lg cursor-pointer transition-colors"
                style={{
                  backgroundColor: layoutMode === 'grid' ? 'var(--bg-subtle)' : 'transparent',
                  color: layoutMode === 'grid' ? 'var(--ink-primary)' : 'var(--ink-tertiary)',
                }}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('list')}
                title="List view"
                aria-label="List view"
                className="p-2 rounded-lg cursor-pointer transition-colors"
                style={{
                  backgroundColor: layoutMode === 'list' ? 'var(--bg-subtle)' : 'transparent',
                  color: layoutMode === 'list' ? 'var(--ink-primary)' : 'var(--ink-tertiary)',
                }}
              >
                <List className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Calm Minimal Empty State */}
        {books.length === 0 ? (
          <div className="py-24 text-center space-y-4">
            <div
              aria-hidden="true"
              className="w-14 h-14 mx-auto rounded-ui-card flex items-center justify-center text-3xl border select-none"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              🌀
            </div>
            <p className="text-base" style={{ color: 'var(--ink-secondary)' }}>
              No books yet
            </p>
          </div>
        ) : filteredBooks.length === 0 ? (
          <div className="py-20 text-center text-sm" style={{ color: 'var(--ink-tertiary)' }}>
            No matching books.
          </div>
        ) : layoutMode === 'grid' ? (
          /* Cover-First Google Play Books Grid */
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-6 gap-y-8">
            {filteredBooks.map((book) => {
              const pct = Math.round(book.progress * 100)
              const menuOpen = openMenuHash === book.bookHash
              return (
                <article key={book.bookHash} className="group flex flex-col relative">
                  {/* Clean Soft-Shadowed Cover (no corner badges) */}
                  <button
                    type="button"
                    onClick={() => openBook(book.bookHash)}
                    className="relative aspect-[2/3] w-full rounded-lg overflow-hidden text-left cursor-pointer shadow-sm transition-all group-hover:-translate-y-1 group-hover:shadow-md border"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    {book.coverDataUrl ? (
                      <img
                        src={book.coverDataUrl}
                        alt={book.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full p-4 flex flex-col justify-between relative">
                        <div
                          className="absolute inset-y-0 left-0 w-2.5"
                          style={{ backgroundColor: 'var(--accent)' }}
                        />
                        <div className="pl-2.5 text-base font-semibold leading-snug line-clamp-4">
                          {book.title}
                        </div>
                        <div
                          className="pl-2.5 text-[11px] truncate"
                          style={{ color: 'var(--ink-secondary)' }}
                        >
                          {book.author || '著者不明'}
                        </div>
                      </div>
                    )}

                    {/* Minimal bottom progress bar only when started */}
                    {pct > 0 && (
                      <div
                        className="absolute inset-x-0 bottom-0 h-1"
                        style={{ backgroundColor: 'rgba(0,0,0,0.12)' }}
                      >
                        <div
                          className="h-full"
                          style={{
                            width: `${pct}%`,
                            backgroundColor: 'var(--accent-deep)',
                          }}
                        />
                      </div>
                    )}
                  </button>

                  {/* Title + Compact Overflow Menu */}
                  <div className="mt-2.5 flex items-start justify-between gap-1">
                    <div className="min-w-0 flex-1">
                      <h2
                        onClick={() => openBook(book.bookHash)}
                        className="text-sm font-medium leading-snug line-clamp-2 cursor-pointer"
                      >
                        {book.title}
                      </h2>
                      <p
                        className="text-xs truncate mt-0.5"
                        style={{ color: 'var(--ink-tertiary)' }}
                      >
                        {book.author || 'Unknown author'}
                        {pct > 0 ? ` · ${pct}%` : ''}
                      </p>
                    </div>

                    <button
                      type="button"
                      aria-label={`Options for ${book.title}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation()
                        setOpenMenuHash(menuOpen ? null : book.bookHash)
                      }}
                      className="p-1 -mr-1 rounded-full opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                      style={{ color: 'var(--ink-secondary)' }}
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Contextual Overflow Menu */}
                  {menuOpen && (
                    <div
                      onPointerDown={(e) => e.stopPropagation()}
                      className="absolute right-0 top-[calc(100%-24px)] z-30 w-48 rounded-ui-control border shadow-lg py-1 text-xs"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-strong)',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuHash(null)
                          openBook(book.bookHash)
                        }}
                        className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        <span>Open book</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setOpenMenuHash(null)
                          const nextMode =
                            resolveWritingMode(book) === 'horizontal' ? 'vertical' : 'horizontal'
                          await updateBookSettings({
                            bookHash: book.bookHash,
                            writingMode: nextMode,
                            forceLtr: nextMode === 'horizontal',
                          })
                        }}
                        className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                        <span>
                          {resolveWritingMode(book) === 'horizontal'
                            ? 'Use Vertical Right-to-Left'
                            : 'Use Horizontal Left-to-Right'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setOpenMenuHash(null)
                          await deleteBook(book.bookHash)
                        }}
                        className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-[var(--bg-subtle)] cursor-pointer"
                        style={{ color: 'var(--pastel-sakura-deep)' }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        ) : (
          /* Clean List Mode */
          <div className="space-y-2">
            {filteredBooks.map((book) => {
              const pct = Math.round(book.progress * 100)
              const bookNotes = noteCountByBook.get(book.bookHash) ?? 0
              return (
                <div
                  key={book.bookHash}
                  className="rounded-ui-control p-3 border flex items-center justify-between gap-4 hover:shadow-xs transition-shadow"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => openBook(book.bookHash)}
                    className="flex items-center gap-4 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div
                      className="w-10 h-14 rounded overflow-hidden shrink-0 border"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      {book.coverDataUrl && (
                        <img
                          src={book.coverDataUrl}
                          alt={book.title}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">
                        {book.title}
                      </div>
                      <div className="text-xs truncate" style={{ color: 'var(--ink-tertiary)' }}>
                        {book.author || 'Unknown author'} · {pct}% read
                        {bookNotes > 0 ? ` · ${bookNotes} notes` : ''}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => deleteBook(book.bookHash)}
                    title="Remove from library"
                    className="p-2 rounded-lg opacity-60 hover:opacity-100 cursor-pointer"
                    style={{ color: 'var(--ink-tertiary)' }}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Floating "+ Import EPUB" Squircle Button (Bottom-Right) */}
      <button
        type="button"
        onClick={importBook}
        className="fixed bottom-6 right-7 z-30 h-14 px-5 rounded-ui-card shadow-lg border flex items-center gap-2.5 text-sm font-medium transition-all hover:-translate-y-0.5 hover:shadow-xl cursor-pointer"
        style={{
          backgroundColor: 'var(--accent-soft)',
          borderColor: 'var(--accent)',
          color: 'var(--accent-deep)',
        }}
      >
        <Plus className="w-5 h-5" />
        <span>Import EPUB</span>
      </button>
    </main>
  )
}
